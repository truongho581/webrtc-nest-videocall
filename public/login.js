const API_BASE = '/rooms';
let camEnabled = localStorage.getItem('camEnabled') !== 'false'; // mặc định true
let micEnabled = localStorage.getItem('micEnabled') !== 'false';

const loginBox = document.getElementById('accountLoginBox');
const roomBox  = document.getElementById('roomBox');
import { socket } from './socket.js';
function showLoginUI() {
  loginBox.classList.remove('hidden');
  roomBox.classList.add('hidden');
}

function showRoomUI() {
  loginBox.classList.add('hidden');
  roomBox.classList.remove('hidden');
}

document.addEventListener('DOMContentLoaded', () => {
  if (localStorage.getItem('access_token')) showRoomUI();
  else showLoginUI();

  updateToggleButtonLabels(); // Cập nhật label nút toggle mic/cam nếu đã lưu trạng thái
});

async function registerAccount() {
  const email = document.getElementById("registerEmail").value.trim();
  const password = document.getElementById("registerPassword").value;
  const errorBox = document.getElementById("registerError");

  errorBox.textContent = ''; // Xóa lỗi cũ nếu có

  if (!email || !password) {
    errorBox.textContent = "⚠️ Vui lòng nhập email và mật khẩu.";
    return;
  }

  try {
    const res = await fetch("/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password })
    });

    const data = await res.json();

    if (res.ok) {
      alert("✅ Đăng ký thành công! Bạn có thể đăng nhập ngay.");
      document.getElementById('accountRegisterBox').classList.add('hidden');
      showLoginUI();
    } else {
      errorBox.textContent = data.message || "❌ Lỗi khi đăng ký.";
    }
  } catch (err) {
    errorBox.textContent = "❌ Lỗi kết nối đến máy chủ.";
    console.error(err);
  }
}


function showRegisterUI() {
  document.getElementById("accountLoginBox").classList.add("hidden");
  document.getElementById("accountRegisterBox").classList.remove("hidden");
}

function requireLogin() {
  if (!localStorage.getItem("access_token")) {
    alert("⚠️ Vui lòng đăng nhập tài khoản trước.");
    return false;
  }
  return true;
}

function showCreateRoom() {
  if (!requireLogin()) return;
  document.getElementById('mainMenu').classList.add('hidden');
  document.getElementById('createRoomForm').classList.remove('hidden');
  document.getElementById('createRoomError').textContent = '';
}

function showJoinRoom() {
  if (!requireLogin()) return;
  document.getElementById('mainMenu').classList.add('hidden');
  document.getElementById('joinRoomForm').classList.remove('hidden');
  document.getElementById('roomIdError').textContent = '';
}

function backToMenu() {
  document.getElementById('mainMenu').classList.remove('hidden');
  document.getElementById('createRoomForm').classList.add('hidden');
  document.getElementById('joinRoomForm').classList.add('hidden');
  document.getElementById('joinPassForm').classList.add('hidden');
  stopPreviewStream();
}

function backToJoin() {
  document.getElementById('joinRoomForm').classList.remove('hidden');
  document.getElementById('joinPassForm').classList.add('hidden');
  const previewVideo = document.getElementById('previewVideo');
  if (previewVideo?.srcObject) {
    previewVideo.srcObject.getTracks().forEach(track => track.stop());
    previewVideo.srcObject = null;
  }
}

function stopPreviewStream() {
  const previewVideo = document.getElementById('previewVideo');
  if (previewVideo?.srcObject) {
    previewVideo.srcObject.getTracks().forEach(track => track.stop());
    previewVideo.srcObject = null;
  }
}
//---------------------------------------------------------
function getOrCreateUserId() {
  let userId = localStorage.getItem('userId');
  if (!userId) {
    userId = crypto.randomUUID();
    localStorage.setItem('userId', userId);
  }
  return userId;
}

document.getElementById('createRoomForm').onsubmit = async function (e) {
  e.preventDefault();
  const roomId = document.getElementById('newRoomId').value.trim();
  const password = document.getElementById('newRoomPass').value;

  try {
    const res = await fetch(`${API_BASE}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId, password })
    });

    if (!res.ok) throw new Error(await res.text());
    const data = await res.json();
    alert(`✅ Tạo phòng thành công!
        🔐 Mã admin: ${data.adminCode}
        👥 Mã user: ${data.userCode}`);
    backToMenu();
  } catch (err) {
    document.getElementById('createRoomError').textContent = err.message;
  }
};

async function verifyRoomId() {
  const roomId = document.getElementById('joinRoomId').value.trim();
  const res = await fetch(`${API_BASE}`);
  const rooms = await res.json();
  const exists = rooms.find(r => r.roomId === roomId);
  if (!exists) {
    document.getElementById('roomIdError').textContent = 'ID phòng không tồn tại';
    return;
  }

  document.getElementById('joinRoomForm').classList.add('hidden');
  document.getElementById('joinPassForm').classList.remove('hidden');
  document.getElementById('joinRoomPass').dataset.roomId = roomId;

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    window.previewStream = stream;
    document.getElementById('previewVideo').srcObject = stream;

    const savedCam = localStorage.getItem('camEnabled');
    const savedMic = localStorage.getItem('micEnabled');
    if (savedCam === 'false') stream.getVideoTracks()[0].enabled = false;
    if (savedMic === 'false') stream.getAudioTracks()[0].enabled = false;
  } catch (err) {
    console.warn('Không thể mở camera:', err);
  }
}
//------------------------------------------------------------------------------------
async function verifyRoomPass() {
  const roomId    = document.getElementById('joinRoomPass').dataset.roomId;
  const password  = document.getElementById('joinRoomPass').value;
  const userName  = document.getElementById('userNameInput').value.trim() || "Ẩn danh";
  const adminCode = document.getElementById('adminCodeInput').value.trim();
  const userCode  = document.getElementById('userCodeInput').value.trim(); // ✅ lấy userCode
  const userId    = getOrCreateUserId();

  try {
    const res = await fetch(`${API_BASE}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId, password })
    });

    if (!res.ok) throw new Error(await res.text());

    localStorage.setItem('room', roomId);
    localStorage.setItem('userName', userName);



    socket.off('you-are-admin');
    socket.off('approved-to-join');
    socket.off('rejected-to-join');

    // ✅ Truyền thêm userCode vào socket emit
    socket.emit('request-join', {
      room: roomId,
      userId,
      userName,
      adminCode,
      userCode
    });

    socket.on('you-are-admin', () => {
      window.location.href = "index.html";
    });

    document.getElementById('roomPassError').textContent = '⏳ Đang chờ chủ phòng duyệt...';

    socket.on('approved-to-join', () => {
      window.location.href = "index.html";
    });

    socket.on('rejected-to-join', () => {
      document.getElementById('roomPassError').textContent = '❌ Bạn đã bị từ chối vào phòng.';
    });

  } catch (err) {
    document.getElementById('roomPassError').textContent = err.message;
  }
}


async function loginAccount() {
  const email    = document.getElementById("loginEmail").value.trim();
  const password = document.getElementById("loginPassword").value;

  const res = await fetch("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password })
  });

  const data = await res.json();
  if (data.access_token) {
    localStorage.setItem("access_token", data.access_token);
    showRoomUI();    
  } else {
    document.getElementById("loginError").textContent = "❌ Sai email hoặc mật khẩu.";
  }
}

function logoutAccount() {
  localStorage.removeItem("access_token");
  localStorage.removeItem("room");
  localStorage.removeItem("userName");
  showLoginUI();
  stopPreviewStream();
}

// Gắn vào global để onclick gọi được
window.loginAccount = loginAccount;
window.logoutAccount = logoutAccount;

// --- Toggle Buttons (Mic/Video) ---
document.getElementById('toggleVideoLoginBtn').addEventListener('click', () => {
  if (!window.previewStream) return;
  const videoTrack = window.previewStream.getVideoTracks()[0];
  if (!videoTrack) return;
  camEnabled = !camEnabled;
  videoTrack.enabled = camEnabled;
  localStorage.setItem('camEnabled', camEnabled);
  updateToggleButtonLabels();
});

document.getElementById('toggleAudioLoginBtn').addEventListener('click', () => {
  if (!window.previewStream) return;
  const audioTrack = window.previewStream.getAudioTracks()[0];
  if (!audioTrack) return;
  micEnabled = !micEnabled;
  audioTrack.enabled = micEnabled;
  localStorage.setItem('micEnabled', micEnabled);
  updateToggleButtonLabels();
});

function updateToggleButtonLabels() {
  document.getElementById('toggleVideoLoginBtn').textContent = camEnabled ? '🔇 Tắt Video' : '🎥 Bật Video';
  document.getElementById('toggleAudioLoginBtn').textContent = micEnabled ? '🎙️ Tắt Mic' : '🎙️ Bật Mic';
}

// Gắn vào window để gọi từ HTML
Object.assign(window, {
  showJoinRoom,
  showCreateRoom,
  backToMenu,
  backToJoin,
  verifyRoomId,
  verifyRoomPass,
  loginAccount,
  logoutAccount,
  registerAccount,
  showRegisterUI
});
