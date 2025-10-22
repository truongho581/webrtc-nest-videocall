// socket.js
let socketInstance;
//'wss://dev-streaming.dhte.vn',
if (!window.socket) {
  window.socket = io( {
    transports: ['websocket', 'polling'],
    upgrade: true,
    reconnection: true,
    reconnectionAttempts: 5,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 20000,
    forceNew: false,
    auth: {
      token: localStorage.getItem("access_token")
    },
    // Add WebSocket-specific options
    transportOptions: {
      websocket: {
        pingTimeout: 60000,
        pingInterval: 25000,
      },
      polling: {
        extraHeaders: {
          'X-Socket-Type': 'polling'
        }
      }
    }
  });

  socketInstance = window.socket;

  socketInstance.on("connect", () => {
    console.log("✅ Socket.IO connected:", socketInstance.id);
    console.log("🔗 Transport type:", socketInstance.io.engine.transport.name);
    
    // Clear any existing timers that might interfere
    if (window.audioStreamInterval) {
      clearInterval(window.audioStreamInterval);
      window.audioStreamInterval = null;
    }
  });

  socketInstance.on("connect_error", (err) => {
    console.error("❌ Socket.IO connect error:", err);
    console.log("🔄 Attempting reconnection...");
    
    // Stop audio processing during connection issues
    if (window.stopRawAudioStreamToServer) {
      window.stopRawAudioStreamToServer();
    }
  });

  socketInstance.on("disconnect", (reason) => {
    console.warn("⚠️ Socket.IO disconnected:", reason);
    
    // Clean up audio processing on disconnect
    if (window.stopRawAudioStreamToServer) {
      window.stopRawAudioStreamToServer();
    }
  });

  // Transport change logging
  socketInstance.io.on("upgrade", () => {
    console.log("⬆️ Upgraded to transport:", socketInstance.io.engine.transport.name);
  });

  socketInstance.io.on("upgradeError", (error) => {
    console.error("❌ Upgrade error:", error);
  });

} else {
  socketInstance = window.socket;
}

export const socket = socketInstance;






// // socket.js
// let socketInstance;

// if (!window.socket) {
//   window.socket = io('wss://dev-streaming.dhte.vn', {
//     transports: ['websocket', 'polling'],
//     reconnection: true,
//     reconnectionAttempts: Infinity,
//     reconnectionDelay: 2000,
//     auth: {
//       token: localStorage.getItem("access_token")
//     }
//   });

//   socketInstance = window.socket;

//   socketInstance.on("connect", () => {
//     console.log("✅ Socket.IO connected:", ⁦socketInstance.id⁩);
//   });

//   socketInstance.on("connect_error", (err) => {
//     console.error("❌ Socket.IO connect error:", err);
//   });
// } else {
//   socketInstance = window.socket;
// }

// export const socket = socketInstance;