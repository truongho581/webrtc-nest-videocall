import * as mediasoupClient from 'https://esm.sh/mediasoup-client@3';
import { socket } from './socket.js';


//
const localVideo = document.getElementById("localVideo");
const videosContainer = document.getElementById("videos");
const transcriptContainer = document.getElementById("transcriptContainer");
const mainVideo = document.getElementById("mainVideo");
const mainVideoContainer = document.getElementById("mainVideoContainer");
const mainSubtitle = document.getElementById("mainSubtitle");
const pendingProducers = [];

let peerConnections = {};
let device;
let sendTransport;
let localStream;
let consumers = new Map();
let isAdmin = false;
let joined = false;
let transportConnected = false;
let recvTransports = new Map(); // producerId => recvTransport
let currentAdminId = null;
let pendingMainVideoId = null;
const userNames = new Map(); // userId => name
const room = localStorage.getItem("room");
if (!room) {
  alert("Không tìm thấy thông tin phòng, vui lòng quay lại trang đăng nhập.");
  window.location.href = "login.html";
} else {
  joinRoomAutomatically();
}

// ✅ Đợi socket kết nối lại rồi mới join
socket.on("approved-to-join", async () => {
  console.log("✅ Được duyệt, chờ kết nối lại trước khi join...");

  // Hàm helper đợi socket.connected === true
  const waitForSocket = () =>
    new Promise(resolve => {
      if (socket.connected) return resolve();
      socket.once("connect", resolve); // chỉ chạy 1 lần khi reconnect
    });

  await waitForSocket();

  const userName = localStorage.getItem("userName") || "Ẩn danh";
  const userId = localStorage.getItem("userId");
  socket.emit("join", { room, userName, userId });
  console.log("📡 Đã gửi join sau khi reconnect.");
});



async function joinRoomAutomatically() {
  try {
    // Mở camera + mic
    localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    localVideo.srcObject = localStream;
    localVideo.muted = true;
    // 🔁 Đồng bộ trạng thái từ localStorage
    const savedCam = localStorage.getItem('camEnabled');
    const savedMic = localStorage.getItem('micEnabled');

    if (savedCam === 'false') {
      const videoTrack = localStream.getVideoTracks()[0];
      if (videoTrack) videoTrack.enabled = false;
      camEnabled = false;
      document.getElementById('toggleVideoBtn').textContent = '🎥 Bật Video';
    }

    if (savedMic === 'false') {
      const audioTrack = localStream.getAudioTracks()[0];
      if (audioTrack) audioTrack.enabled = false;
      micEnabled = false;
      document.getElementById('toggleAudioBtn').textContent = '🎙️ Bật Mic';
    }
    // Tham gia phòng
    const userName = localStorage.getItem("userName") || "Ẩn danh";
    const userId = localStorage.getItem("userId"); // ✅ Thêm dòng này

    socket.emit("join", { room, userName, userId }); // ✅ Gửi cả userId thật

    // Khởi tạo kết nối SFU
    await joinSFU();

    joined = true;
    console.log("✅ Đã tự động tham gia phòng:", room);
  } catch (err) {
    console.error("❌ Không lấy được camera hoặc lỗi SFU:", err);
  }
}
async function joinSFU() {
  if (sendTransport) {
    console.warn("🚫 Transport đã tồn tại, bỏ qua việc tạo lại.");
    return;
  }
  // ⛔ KHÔNG khởi tạo device ở ngoài hàm!
  device = new mediasoupClient.Device({
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
  });

  // Lấy cấu hình router từ server
  const rtpCapabilities = await new Promise(res =>
    socket.emit("getRouterRtpCapabilities", null, res)
  );
  await device.load({ routerRtpCapabilities: rtpCapabilities });
  await flushPendingProducers();// ✅ xử lý các producer đã xếp hàng
  
  // Tạo transport gửi
  const transportOptions = await new Promise(res =>
    socket.emit("createTransport", null, res)
  );
  sendTransport = device.createSendTransport(transportOptions);

  // Kết nối transport
  sendTransport.on("connect", ({ dtlsParameters }, cb, errCb) => {
    if (transportConnected) return cb(); // Nếu đã connect, bỏ qua

    socket.emit("connectTransport", { dtlsParameters }, (response) => {
      if (response?.error) {
        console.error("❌ Lỗi connectTransport:", response.error);
        errCb(new Error(response.error));
      } else {
        transportConnected = true;
        cb();
      }
    });
  });

  // Sự kiện gửi track (produce)
  sendTransport.on("produce", async ({ kind, rtpParameters }, cb) => {
    socket.emit("produce", { kind, rtpParameters }, (res) => {
      if (res?.error) {
        console.error("❌ Lỗi khi produce:", res.error);
      } else {
        console.log("📡 Producer đã đăng ký thành công:", res.id);
        cb({ id: res.id });
      }
    });
  });

  // ✅ Produce cả audio và video track
  for (const track of localStream.getTracks()) {
    await sendTransport.produce({ track });
  }

  // ❌ Bỏ hoàn toàn raw audio, không gọi startRawAudioStreamToServer()

}

socket.on("new-producer", handleNewProducer);
async function handleNewProducer({ producerId, userId })  {
  console.log("📥 Nhận new-producer:", producerId, "từ user:", userId);

  if (!producerId || !device || !device.loaded) {
    console.warn("⏳ Đưa vào hàng đợi vì device chưa sẵn sàng:", producerId);
    pendingProducers.push({ producerId, userId });
    return;
  }

  const consumerData = await new Promise(res =>
    socket.emit("consume", { producerId, rtpCapabilities: device.rtpCapabilities }, res)
  );

  if (consumerData.error) {
    console.warn("❌ Lỗi consume:", consumerData.error);
    return;
  }

  const { id, kind, rtpParameters, transportParams } = consumerData;

  // ✅ Tái sử dụng recvTransport (key: 'default')
  let recvTransport = recvTransports.get('default');
  if (!recvTransport) {
    recvTransport = device.createRecvTransport(transportParams);
    recvTransport.on("connect", ({ dtlsParameters }, cb) => {
      socket.emit("connectRecvTransport", { dtlsParameters });
      cb();
    });
    recvTransports.set('default', recvTransport);
  }

  try {
    const consumer = await recvTransport.consume({ id, producerId, kind, rtpParameters });
    console.log("✅ Đã consume", kind, "→ track:", consumer.track);

    consumers.set(producerId, consumer);

    const stream = new MediaStream();
    stream.addTrack(consumer.track);

    if (kind === "video") {
      if (stream.getVideoTracks().length === 0) {
        console.warn("⚠️ Stream không có video track:", producerId);
        return;
      }
      addRemoteVideo(producerId, stream, userId);
    } else if (kind === "audio") {
        if (userId === socket.id) {
          console.log("🔇 Bỏ qua consume audio của chính mình:", producerId);
          return;
        }
      if (stream.getAudioTracks().length === 0) {
        console.warn("⚠️ Stream không có audio track:", producerId);
        return;
      }

      const audioElement = document.createElement("audio");
      audioElement.srcObject = stream;
      audioElement.autoplay = true;
      audioElement.controls = false;
      audioElement.style.display = "none";
      document.body.appendChild(audioElement);

      console.log("🔊 Đã thêm audio element để phát tiếng:", producerId);
    } else {
      console.log("📦 Đã nhận track không xác định:", kind);
    }
  } catch (err) {
    console.error("❌ Lỗi khi consume:", err);
  }

};


async function flushPendingProducers() {
  while (pendingProducers.length > 0) {
    const { producerId, userId } = pendingProducers.shift();
    console.log("✅ Đang xử lý lại producer từ hàng đợi:", producerId);
    await handleNewProducer({ producerId, userId }); // ✅ Gọi đúng lại logic
  }
}
function addRemoteVideo(producerId, stream, userId) {
  const videoId = "video-" + producerId;

  // ❌ Bỏ qua nếu video là của chính mình (đã hiển thị ở localVideo)
  if (userId === socket.id) {
    console.log("🙈 Bỏ qua video của chính mình:", producerId);
    return;
  }
  // Tránh thêm trùng
  if (document.getElementById(videoId)) return;
  const wrapper = document.createElement("div");
  wrapper.dataset.userId = userId;
  wrapper.id = "wrapper-" + producerId;
  wrapper.style.position = "relative";
  wrapper.style.display = "inline-block";
  const video = document.createElement("video");
  video.id = videoId;
  video.srcObject = stream;
  video.autoplay = true;
  video.playsInline = true;
  video.muted = true;

  video.onloadedmetadata = () => {
    video.play().catch(e => console.warn("❌ Không thể tự động phát:", e));
  };

  video.addEventListener("click", () => setMainVideo(video));

  wrapper.className = "video-wrapper"; // 👈 gán class để áp dụng CSS
  wrapper.appendChild(video);
  // 👇 Tạo label tên người dùng
  const nameLabel = document.createElement("div");
  nameLabel.className = "video-name-label"; // 👈 dùng class thay vì style từng dòng
  nameLabel.innerText = getUserNameById(userId);
  wrapper.appendChild(nameLabel);
  videosContainer.appendChild(wrapper);;

  const isAdminVideo = userId === currentAdminId;
  const isMainEmptyOrLocal =
    !mainVideo.srcObject || mainVideo.srcObject === localVideo.srcObject;

  // Gán video admin làm main nếu chưa có main
  if (isAdminVideo && isMainEmptyOrLocal) {
    console.log("👑 Gán video admin làm mainVideo");
    setMainVideo(video);
  }
  // 👇 Nếu bạn là admin và user này KHÔNG phải chính bạn → thêm nút kick
  if (isAdmin && userId !== socket.id) {
    const kickBtn = document.createElement("button");
    kickBtn.textContent = "❌";
    kickBtn.style.position = "absolute";
    kickBtn.style.top = "4px";
    kickBtn.style.right = "4px";
    kickBtn.style.zIndex = 20;
    kickBtn.style.padding = "4px 8px";
    kickBtn.style.backgroundColor = "#f34b4b";
    kickBtn.style.color = "white";
    kickBtn.style.border = "none";
    kickBtn.style.borderRadius = "4px";
    kickBtn.style.cursor = "pointer";

    kickBtn.onclick = () => {
      const name = getUserNameById(userId);
      if (confirm(`Bạn có chắc muốn kick ${name} khỏi phòng?`)) {
        socket.emit('kick', userId);
      }
    };

    wrapper.appendChild(kickBtn);
  }
  // Nếu video đang chờ để làm mainVideo (đến muộn)
  if (userId === pendingMainVideoId) {
    console.log("✅ Gán video đã chờ làm mainVideo:", videoId);
    setMainVideo(video);
    pendingMainVideoId = null;
  }
  console.log("🎥 Đã thêm video từ producer:", producerId);
}


function setMainVideo(videoElement) {
  if (videoElement && videoElement.srcObject) {
    // ✅ KHÔNG đổi srcObject nếu stream cũ = stream mới
    if (mainVideo.srcObject === videoElement.srcObject) {
      console.log("✅ mainVideo đã có stream này rồi:", videoElement.id);
      return;
    }

    mainVideo.srcObject = videoElement.srcObject;

    // ✅ Mute nếu là video của chính mình
    const isOwnVideo =
      videoElement === localVideo ||
      (isAdmin && videoElement.id === "video-" + socket.id);
    mainVideo.muted = isOwnVideo;

    mainVideoContainer.style.display = "block";

    // ✅ LUÔN đợi loadedmetadata rồi mới play
    mainVideo.onloadedmetadata = () => {
      mainVideo.play().then(() => {
        console.log("🎯 mainVideo đang phát:", videoElement.id);
      }).catch(e => {
        console.warn("❌ mainVideo không thể phát:", e);
      });
    };
  } else {
    mainVideo.srcObject = null;
    mainVideoContainer.style.display = "none";
  }
}


localVideo.addEventListener("click", () => setMainVideo(localVideo));
mainVideo.addEventListener("click", () => setMainVideo(null));

// ------------------ ADMIN ------------------
socket.on("you-are-admin", () => {
  isAdmin = true;
  currentAdminId = socket.id;
  document.getElementById("pendingRequestsBox").style.display = "block";
  socket.emit('get-pending-users');
});
socket.on('kicked', () => {
  alert('❌ Bạn đã bị quản trị viên đuổi khỏi phòng!');
  localStorage.removeItem('room');
  window.location.href = 'login.html';
});
socket.on("users-in-room", ({ users, adminId }) => {
  currentAdminId = adminId;
  console.log("📌 Nhận adminId:", adminId);
  // Cập nhật tên người dùng
  userNames.clear();
  users.forEach(u => userNames.set(u.id, u.name));
  const isMainEmptyOrLocal =
    !mainVideo.srcObject ||
    mainVideo.srcObject === localVideo.srcObject;

  if (socket.id === currentAdminId) {
    // Chính mình là admin → dùng localVideo làm main
    if (isMainEmptyOrLocal) {
      setMainVideo(localVideo);
      console.log("👑 Chính bạn là admin, đặt localVideo làm mainVideo");
    }
    return;
  }

  // Nếu mình không phải admin, chờ video admin khác xuất hiện
  const videoEl = document.getElementById("video-" + currentAdminId);
  if (videoEl && isMainEmptyOrLocal) {
    setMainVideo(videoEl);
    console.log("👑 Gán mainVideo cho admin:", currentAdminId);
    pendingMainVideoId = null;
  } else if (!videoEl) {
    pendingMainVideoId = currentAdminId;
    console.log("⏳ Video admin chưa có, lưu pending:", currentAdminId);
  }
});

socket.on("approve-request", ({ userId, userName }) => {
  const container = document.getElementById("pendingRequestsList");
  if (!container) return;

  // ✅ Nếu đã có entry rồi thì bỏ qua (tránh thêm trùng)
  if (document.getElementById("pending-" + userId)) return;

  // Tạo dòng chứa tên + 2 nút
  const entry = document.createElement("div");
  entry.id = "pending-" + userId;
  entry.style.marginBottom = "10px";

  const name = document.createElement("span");
  name.innerHTML = `<b>${userName}</b> đang chờ duyệt: `;
  entry.appendChild(name);

  const approveBtn = document.createElement("button");
  approveBtn.textContent = "✅ Duyệt";
  approveBtn.style.marginLeft = "8px";
  approveBtn.addEventListener("click", () => {
    socket.emit("approve-user", { userId });
    entry.remove(); // Xoá khỏi giao diện
  });

  const rejectBtn = document.createElement("button");
  rejectBtn.textContent = "❌ Từ chối";
  rejectBtn.style.marginLeft = "4px";
  rejectBtn.addEventListener("click", () => {
    socket.emit("reject-user", { userId });
    entry.remove();
  });

  entry.appendChild(approveBtn);
  entry.appendChild(rejectBtn);
  container.appendChild(entry);
});

socket.on("pending-users", (pending) => {
  console.log("📌 Nhận pending-users:", pending);
  
  const box = document.getElementById("pendingRequestsBox");
  if (box) box.style.display = "block"; // Luôn show nếu có pending

  const container = document.getElementById("pendingRequestsList");
  if (!container) return;

  container.innerHTML = ""; // Xoá cũ

  pending.forEach(({ userId, userName }) => {
    if (document.getElementById("pending-" + userId)) return;

    const entry = document.createElement("div");
    entry.id = "pending-" + userId;
    entry.style.marginBottom = "10px";

    const name = document.createElement("span");
    name.innerHTML = `<b>${userName}</b> đang chờ duyệt: `;
    entry.appendChild(name);

    const approveBtn = document.createElement("button");
    approveBtn.textContent = "✅ Duyệt";
    approveBtn.style.marginLeft = "8px";
    approveBtn.addEventListener("click", () => {
      socket.emit("approve-user", { userId });
      entry.remove();
    });

    const rejectBtn = document.createElement("button");
    rejectBtn.textContent = "❌ Từ chối";
    rejectBtn.style.marginLeft = "4px";
    rejectBtn.addEventListener("click", () => {
      socket.emit("reject-user", { userId });
      entry.remove();
    });

    entry.appendChild(approveBtn);
    entry.appendChild(rejectBtn);
    container.appendChild(entry);
  });
});


// ------------------ TRANSCRIPTION ------------------
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition;
let finalTranscript = "";

if (SpeechRecognition) {
  recognition = new SpeechRecognition();
  recognition.lang = "vi-VN";
  recognition.continuous = true;
  recognition.interimResults = true;

  recognition.onend = () => {
    if (isAdmin && !document.getElementById("stopTranscribeBtn").disabled) recognition.start();
  };

  recognition.onresult = (event) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; ++i) {
      const transcript = event.results[i][0].transcript;
      if (event.results[i].isFinal) finalTranscript += transcript + " ";
      else interim += transcript;
    }

    const fullText = finalTranscript + interim;
    transcriptContainer.innerText = fullText;
    if (isAdmin) socket.emit("transcript", fullText);
  };
}

document.getElementById("startTranscribeBtn").addEventListener("click", () => {
  if (!isAdmin) return alert("Chỉ admin mới được ghi âm.");
  finalTranscript = "";
  recognition?.start();
  socket.emit("start-transcript");
  transcriptContainer.innerText = "🎤 Đang ghi giọng nói...";
  document.getElementById("startTranscribeBtn").disabled = true;
  document.getElementById("stopTranscribeBtn").disabled = false;
});

document.getElementById("stopTranscribeBtn").addEventListener("click", () => {
  recognition?.stop();
  socket.emit("stop-transcript");
  if (finalTranscript.trim()) socket.emit("transcript", finalTranscript);
  transcriptContainer.innerText = finalTranscript || "🛑 Không có nội dung nào.";
  document.getElementById("startTranscribeBtn").disabled = false;
  document.getElementById("stopTranscribeBtn").disabled = true;
});

socket.on("transcript", (text) => {
  const words = text.trim().split(/\s+/);
  const shortText = words.slice(-15).join(" ");
  transcriptContainer.innerText = shortText;

  const mainStream = mainVideo.srcObject;
  const adminVideo = [...document.querySelectorAll("video")].find(v => v.srcObject === mainStream);
  if (adminVideo && mainSubtitle) {
    mainSubtitle.textContent = shortText;
  }
});

socket.on("start-transcript", () => {
  transcriptContainer.innerText = "🎤 Admin đang ghi giọng nói...";
});

socket.on("stop-transcript", () => {
  transcriptContainer.innerText = "🛑 Admin đã dừng ghi.";
});
socket.on('log-announced-ip', (ip) => {
  console.log("📡 announcedIp từ server gửi về:", ip);
});

socket.on("user-left", (userId) => {
  console.log("👋 Người dùng rời phòng:", userId);

  // Xóa wrapper video
  document.querySelectorAll(`#videos > div[id^="wrapper-"]`).forEach(el => {
    if (el.dataset?.userId === userId) {
      console.log("🧹 Xóa khung video của:", userId);
      el.remove();
    }
  });

  // Fallback nếu wrapper không có
  const video = document.getElementById("video-" + userId);
  if (video) {
    console.log("🧹 Fallback: Xóa video trực tiếp của:", userId);
    video.remove();
  }

  // Gỡ peerConnection nếu có
  if (peerConnections?.[userId]) {
    peerConnections[userId].close();
    delete peerConnections[userId];
  }

  // Nếu mainVideo đang là user này → reset
  const mainStream = mainVideo.srcObject;
  const allVideos = document.querySelectorAll("video");
  for (const v of allVideos) {
    if (v.dataset?.userId === userId && v.srcObject === mainStream) {
      console.log("🛑 Đặt lại mainVideo vì user rời:", userId);
      setMainVideo(null);
      pendingMainVideoId = null;
      break;
    }
  }

  // Cleanup consumers
  for (const [producerId, consumer] of consumers.entries()) {
    if (consumer.appData?.userId === userId || producerId.includes(userId)) {
      console.log("❌ Close consumer từ user:", userId);
      consumer.close();
      consumers.delete(producerId);
    }
  }

  // Cleanup tên
  userNames.delete(userId);
});


let micEnabled = true;
let camEnabled = true;

document.getElementById("toggleAudioBtn").addEventListener("click", async () => {
  if (!localStream) return;

  const audioTrack = localStream.getAudioTracks()[0];
  if (!audioTrack) return;

  micEnabled = !micEnabled;
  audioTrack.enabled = micEnabled;

  // 🔁 Lưu trạng thái mic vào localStorage để đồng bộ
  localStorage.setItem('micEnabled', micEnabled ? 'true' : 'false');

  document.getElementById("toggleAudioBtn").textContent = micEnabled ? "🎙️ Tắt Mic" : "🎙️ Bật Mic";
  console.log("🎤 Mic đã", micEnabled ? "bật" : "tắt");

  // ❌ Không gọi raw audio nữa, chỉ bật/tắt audio track WebRTC

});


document.getElementById("toggleVideoBtn").addEventListener("click", () => {
  if (!localStream) return;
  const videoTrack = localStream.getVideoTracks()[0];
  if (!videoTrack) return;

  camEnabled = !camEnabled;
  videoTrack.enabled = camEnabled;

  // 🔁 Lưu trạng thái camera vào localStorage để đồng bộ
  localStorage.setItem('camEnabled', camEnabled ? 'true' : 'false');

  document.getElementById("toggleVideoBtn").textContent = camEnabled ? "🔇 Tắt Video" : "🎥 Bật Video";
  console.log("📷 Camera đã", camEnabled ? "bật" : "tắt");
});


// let audioProcessor = null;
// let audioSource = null;
// let audioContext = null;

// async function startRawAudioStreamToServer() {
//   try {
//     // ✅ Reuse existing localStream instead of calling getUserMedia again
//     if (!localStream) {
//       console.warn("⚠️ No localStream available for audio processing");
//       return;
//     }

//     const audioTracks = localStream.getAudioTracks();
//     if (audioTracks.length === 0) {
//       console.warn("⚠️ No audio tracks available in localStream");
//       return;
//     }

//     // Stop any existing audio processing
//     stopRawAudioStreamToServer();

//     // ✅ Chỉ tạo mới nếu chưa có hoặc đã bị đóng
//     if (!audioContext || audioContext.state === "closed") {
//       audioContext = new (window.AudioContext || window.webkitAudioContext)();
//     } else if (audioContext.state === "suspended") {
//       await audioContext.resume();
//     }
//     audioSource = audioContext.createMediaStreamSource(localStream);
    
//     // Use smaller buffer size to reduce latency and resource usage
//     audioProcessor = audioContext.createScriptProcessor(8192, 1, 1);

//     if (audioContext.state === "suspended") {
//       await audioContext.resume();
//     }

//     audioSource.connect(audioProcessor);
//     audioProcessor.connect(audioContext.destination);

//     // Add throttling to reduce WebSocket load
//     let lastSendTime = 0;
//     const SEND_INTERVAL = 50; // Send every 50ms instead of every buffer

//     // Gửi sự kiện báo server bắt đầu nhận âm thanh
//     socket.emit("audio-start");

//     audioProcessor.onaudioprocess = (event) => {
//       const now = Date.now();
//       if (now - lastSendTime < SEND_INTERVAL) return;
      
//       const input = event.inputBuffer.getChannelData(0);
//       const int16 = new Int16Array(input.length);
//       for (let i = 0; i < input.length; i++) {
//         int16[i] = Math.max(-32768, Math.min(32767, input[i] * 32767));
//       }
      
//       // Only send if mic is enabled and socket is connected
//       if (micEnabled && socket.connected) {
//         socket.emit("audio-stream", int16.buffer);
//         lastSendTime = now;
//       }
//     };

//     console.log("🎙️ Bắt đầu gửi âm thanh qua Socket.IO");
//   } catch (err) {
//     console.error("❌ Lỗi khi truy cập mic:", err);
//   }
// }

// function stopRawAudioStreamToServer() {
//   try {
//     if (audioProcessor) {
//       audioProcessor.disconnect();
//       audioProcessor.onaudioprocess = null;
//       audioProcessor = null;
//     }
//     if (audioSource) {
//       audioSource.disconnect();
//       audioSource = null;
//     }
//     // if (audioContext && audioContext.state !== 'closed') {
//     //   audioContext.close().then(() => {
//     //     console.log("🔇 Audio context closed successfully");
//     //   }).catch(err => {
//     //     console.warn("⚠️ Error closing audio context:", err);
//     //   });
//     //   audioContext = null;
//     // }
    
//     // Only emit if socket is connected
//     // if (socket.connected) {
//     //   socket.emit("audio-stop");
//     // }
//     // console.log("🛑 Đã dừng gửi âm thanh tới server");
//   } catch (err) {
//     console.error("❌ Error stopping audio stream:", err);
//   }
// }

// // Expose functions to global scope for socket.js
// window.stopRawAudioStreamToServer = stopRawAudioStreamToServer;

// function shutdownAudioSystem() {
//   if (audioProcessor) {
//     audioProcessor.disconnect();
//     audioProcessor = null;
//   }
//   if (audioSource) {
//     audioSource.disconnect();
//     audioSource = null;
//   }
//   // if (rawAudioWS) {
//   //   rawAudioWS.close();
//   //   rawAudioWS = null;
//   // }
//   if (audioContext) {
//     audioContext.close();
//     audioContext = null;
//   }
//   console.log("🛑 Đã tắt toàn bộ hệ thống âm thanh");
// }
// let audioQueue = [];
// let playing = false;

// socket.on("audio-boosted", (buffer) => {
//   audioQueue.push(buffer);
//   if (!playing) playFromQueue();
// });

// async function playFromQueue() {
//   playing = true;
//   while (audioQueue.length > 0) {
//     const buffer = audioQueue.shift();
//     await playBuffer(buffer);
//     await new Promise(res => setTimeout(res, 30)); // ⏳ delay 30ms giữa mỗi đoạn để tránh giật
//   }
//   playing = false;
// }

// async function playBuffer(buffer) {
//   if (!audioContext) {
//     audioContext = new (window.AudioContext || window.webkitAudioContext)();
//   } else if (audioContext.state === "suspended") {
//     await audioContext.resume();
//   }

//   const int16 = new Int16Array(buffer);
//   const float32 = new Float32Array(int16.length);
//   for (let i = 0; i < int16.length; i++) {
//     float32[i] = int16[i] / 32768;
//   }

//   const audioBuffer = audioContext.createBuffer(1, float32.length, 48000);
//   audioBuffer.copyToChannel(float32, 0);

//   const source = audioContext.createBufferSource();
//   source.buffer = audioBuffer;
//   source.connect(audioContext.destination);
//   source.start();
// }


function getUserNameById(id) {
  return userNames.get(id) || "Ẩn danh";
}

