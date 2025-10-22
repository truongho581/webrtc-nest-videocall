import {
  WebSocketGateway,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  ConnectedSocket,
  MessageBody,
} from '@nestjs/websockets';
import { Socket } from 'socket.io';
import { Logger } from '@nestjs/common';
import { MediasoupService } from '../../mediasoup/mediasoup.service';
import { AudioService } from '../../audio/audio.service';
import { RoomService } from '../../room/room.service';
import { Server } from 'socket.io';
import { WebSocketServer } from '@nestjs/websockets';
import * as bcrypt from 'bcrypt';
import * as dotenv from 'dotenv';
dotenv.config();

@WebSocketGateway({
  cors: {
    origin: ["https://dev-streaming.dhte.vn", "https://localhost:3000", "http://172.17.0.1:3000"],
    credentials: true,
  },
  transports: ['websocket', 'polling'],
  allowEIO3: true,
  path: '/socket.io/',
  serveClient: true,
  pingTimeout: 60000,
  pingInterval: 25000,
})
export class WsGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  private logger = new Logger(WsGateway.name);
  private transportConnectedFlags = new Map<string, boolean>();
  private recvConnectedFlags = new Map<string, boolean>();
  private roomAdmins = new Map<string, string>();
  private socketRooms = new Map<string, string>();
  private socketProducers = new Map<string, any[]>();
  private socketConsumers = new Map<string, any[]>();
  private socketUserNames = new Map<string, string>();
  private transports: Map<string, { sendTransport?: any; recvTransport?: any }> = new Map();
  private socketUserIds = new Map<string, string>();      // ✅ socketId → userId
  

  constructor(
    private mediasoupService: MediasoupService,
    private audioService: AudioService,
    private roomService: RoomService,
  ) {
    this.logger.log('🔧 WebSocket Gateway constructor called');
    try {
      this.logger.log('📊 Dependencies injected successfully');
    } catch (error) {
      this.logger.error('❌ Error in WebSocket Gateway constructor:', error);
    }
  }

  afterInit(server: any) {
    this.logger.log('🚀 WebSocket Gateway initialized successfully');
    this.logger.log('📡 Socket.IO server is ready to accept connections');
  }

  handleConnection(socket: Socket) {
    this.logger.log(`🔌 Client connected: ${socket.id}`);
    this.logger.log(`🔗 Transport: ${socket.conn.transport.name}`);
    this.logger.log(`🌐 Client IP: ${socket.handshake.address}`);
  }

  async handleDisconnect(socket: Socket) {
    const room = this.socketRooms.get(socket.id);
    const userId = this.socketUserIds.get(socket.id);

    if (room && userId) {
      await this.roomService.removeParticipant(room, userId);
    }

    this.cleanup(socket);
  }

  @WebSocketServer() server: Server;

  @SubscribeMessage('join')
  async onJoin(
    @MessageBody() data: { room: string; userId: string; userName: string },
    @ConnectedSocket() socket: Socket,
  ) {
    const { room, userId, userName } = data;

    const existingRoom = await this.roomService.getRoom(room);
    if (!existingRoom) {
      socket.emit('join-error', 'Phòng chưa tồn tại! Vui lòng tạo phòng trước.');
      return;
    }

    socket.join(room);

    this.socketRooms.set(socket.id, room);
    this.socketUserNames.set(socket.id, userName);
    this.socketUserIds.set(socket.id, userId);

    // ✅ Nếu đúng adminUserId ➜ Khôi phục quyền admin và set DB online
    if (existingRoom.adminUserId && existingRoom.adminUserId === userId) {
      this.roomAdmins.set(room, socket.id); // Optional: RAM Map
      await this.roomService.setAdminOnline(room); // ✅ Cập nhật DB
      socket.emit('you-are-admin');
      this.logger.log(`👑 Khôi phục quyền admin cho ${userName}`);
    }

    await this.roomService.addParticipant(room, userId, userName);

    const allSockets = await socket.in(room).allSockets();

    const usersInRoom = [...allSockets]
      .filter((id) => id !== socket.id)
      .map((id) => ({
        id,
        name: this.socketUserNames.get(id) || 'Ẩn danh',
      }));

    // Gửi producer từ peer cũ → peer mới (chiều 1)
    for (const socketId of allSockets) {
      if (socketId === socket.id) continue;
      const producers = this.socketProducers.get(socketId) || [];
      setTimeout(() => {
        for (const producer of producers) {
          socket.emit('new-producer', {
            producerId: producer.id,
            userId: socketId,
          });
        }
      }, 100);
    }

    // Gửi danh sách user
    const adminId = this.roomAdmins.get(room);
    this.server.to(room).emit('users-in-room', {
      users: [...allSockets].map((id) => ({
        id,
        name: this.socketUserNames.get(id) || 'Ẩn danh',
      })),
      adminId,
    });

    socket.to(room).emit('new-user', {
      id: socket.id,
      name: userName,
    });

    // Gửi producer từ peer mới → peer cũ (chiều 2)
    const myProducers = this.socketProducers.get(socket.id) || [];
    for (const socketId of allSockets) {
      if (socketId === socket.id) continue;
      for (const producer of myProducers) {
        this.server.to(socketId).emit('new-producer', {
          producerId: producer.id,
          userId: socket.id,
        });
      }
    }
  }



  @SubscribeMessage('request-join')
  async onRequestJoin(
    @MessageBody() data: { room: string; userId: string; userName: string; adminCode?: string; userCode?: string },
    @ConnectedSocket() socket: Socket,
  ) {
    const { room, userId, userName, adminCode, userCode } = data;

    const roomData = await this.roomService.getRoomWithCodes(room);
    if (!roomData) {
      socket.emit('join-error', 'Phòng không tồn tại');
      return;
    }

    // ✅ KHÔNG dùng roomAdmins RAM nữa — kiểm tra adminOnline trong DB
    if (!roomData.adminOnline) {
      const isAdmin = adminCode && await bcrypt.compare(adminCode, roomData.adminCode);
      if (isAdmin) {
        // ✅ Ghi vào RAM map nếu muốn giữ socketId admin (optional)
        this.roomAdmins.set(room, socket.id);

        // ✅ Update DB: adminUserId + adminOnline
        await this.roomService.setAdminUserId(room, userId);
        await this.roomService.setAdminOnline(room);

        socket.emit('you-are-admin');

        // ✅ Lưu socket map
        this.socketRooms.set(socket.id, room);
        this.socketUserNames.set(socket.id, userName);
        this.socketUserIds.set(socket.id, userId);

        // ✅ Gọi onJoin như thường
        await this.onJoin({ room, userId, userName }, socket);

        // Gửi danh sách pending cho admin mới
        const pending = roomData?.pendingRequests || [];
        socket.emit('pending-users', pending);

        return;
      }

      // Nếu không nhập adminCode đúng ➜ cho user request-join bình thường
      if (userCode) {
        const isUser = await bcrypt.compare(userCode, roomData.userCode);
        if (!isUser) {
          socket.emit('join-error', 'Sai mã user.');
          return;
        }
      } else {
        socket.emit('join-error', 'Thiếu mã user.');
        return;
      }

      // Lưu pending request
      this.socketRooms.set(socket.id, room);
      this.socketUserNames.set(socket.id, userName);
      this.socketUserIds.set(socket.id, userId);

      await this.roomService.addPendingRequest(room, userId, userName);

      socket.emit('waiting-approval');
      return;
    }

    // ✅ Phòng đã có adminOnline thì flow pending như thường
    const isUser = userCode && await bcrypt.compare(userCode, roomData.userCode);
    if (!isUser) {
      socket.emit('join-error', 'Sai mã user.');
      return;
    }

    this.socketRooms.set(socket.id, room);
    this.socketUserNames.set(socket.id, userName);
    this.socketUserIds.set(socket.id, userId);

    await this.roomService.addPendingRequest(room, userId, userName);

    const adminId = this.roomAdmins.get(room);
    if (adminId) {
      const adminSocket = this.server.sockets.sockets.get(adminId);
      if (adminSocket) {
        adminSocket.emit('approve-request', { userId, userName });
      }
    }

    socket.emit('waiting-approval');
  }

  @SubscribeMessage('approve-user')
  async onApproveUser(
    @MessageBody() data: { userId: string },
    @ConnectedSocket() socket: Socket,
  ) {
    const room = this.socketRooms.get(socket.id);
    if (!room) return;

    const adminId = this.roomAdmins.get(room);
    if (adminId !== socket.id) return;

    // Tìm socketId của user có userId này
    const targetSocketId = [...this.socketRooms.entries()]
      .find(([sid, r]) => r === room && this.socketUserIds?.get?.(sid) === data.userId)?.[0];

    if (!targetSocketId) return;

    const userSocket = this.server.sockets.sockets.get(targetSocketId);
    if (!userSocket) return;

    const roomData = await this.roomService.getRoom(room);
    const pendingUser = roomData?.pendingRequests.find(p => p.userId === data.userId);
    const userName = pendingUser?.userName || 'Ẩn danh';

    await this.roomService.removePendingRequest(room, data.userId);
    //await this.roomService.addParticipant(room, data.userId, userName);

    this.socketUserNames.set(targetSocketId, userName);
    this.socketRooms.set(targetSocketId, room);

    const targetUserId = this.socketUserIds.get(targetSocketId);
    if (!targetUserId) {
      console.warn('❗ Không tìm thấy userId tương ứng với socket:', targetSocketId);
      return;
    }

    userSocket.emit('approved-to-join');

    // ✅ Gửi vào onJoin đúng kiểu
    //await this.onJoin({ room, userId: targetUserId, userName }, userSocket);
  }

  @SubscribeMessage('reject-user')
  async onRejectUser(
    @MessageBody() data: { userId: string },
    @ConnectedSocket() socket: Socket,
  ) {
    const room = this.socketRooms.get(socket.id);
    if (!room) return;

    const adminId = this.roomAdmins.get(room);
    if (adminId !== socket.id) return;

    // ✅ Tìm socketId của user từ Map
    const targetSocketId = [...this.socketUserIds.entries()]
      .find(([sid, uid]) => this.socketRooms.get(sid) === room && uid === data.userId)?.[0];

    if (!targetSocketId) return;

    const userSocket = this.server.sockets.sockets.get(targetSocketId);
    if (!userSocket) return;

    await this.roomService.removePendingRequest(room, data.userId);

    userSocket.emit('rejected-to-join');

    // ❗ Optional: ngắt kết nối nếu muốn
    userSocket.disconnect(true);
  }

  @SubscribeMessage('get-pending-users')
  async onGetPendingUsers(@ConnectedSocket() socket: Socket) {
    const room = this.socketRooms.get(socket.id);
    if (!room) return;
    const roomData = await this.roomService.getRoom(room);
    const pending = roomData?.pendingRequests || [];
    socket.emit('pending-users', pending);
  }

  @SubscribeMessage('kick')
  async onKick(@MessageBody() targetId: string, @ConnectedSocket() socket: Socket) {
    const room = this.socketRooms.get(socket.id);
    if (!room || this.roomAdmins.get(room) !== socket.id) return;

    const targetSocket = socket.nsp.sockets.get(targetId);
    if (targetSocket) {
      targetSocket.emit('kicked');
      targetSocket.leave(room);
      targetSocket.disconnect();
      await this.broadcastUsersInRoom(room);
      socket.to(room).emit('user-left', targetId);
    }
  }

  @SubscribeMessage('leave')
  onLeave(@ConnectedSocket() socket: Socket) {
    this.cleanup(socket);
    }
  private async broadcastUsersInRoom(room: string) {
    const sockets = await this.server.in(room).fetchSockets();
    const users = sockets.map(s => ({
      id: s.id,
      name: this.socketUserNames.get(s.id) || 'Ẩn danh',
    }));
    const adminId = this.roomAdmins.get(room);
    this.server.to(room).emit('users-in-room', { users, adminId });
  }

  private async cleanup(socket: Socket) {
    const room = this.socketRooms.get(socket.id);
    const userId = this.socketUserIds.get(socket.id);

    if (room && userId) {
      await this.roomService.removeParticipant(room, userId);
      await this.roomService.removePendingRequest(room, userId);
      socket.to(room).emit('user-left', socket.id);

      this.socketRooms.delete(socket.id);
      this.socketUserNames.delete(socket.id);
      this.socketUserIds.delete(socket.id);

      const currentAdminId = this.roomAdmins.get(room);
      if (currentAdminId === socket.id) {
        this.roomAdmins.delete(room); // Optional: RAM Map
        await this.roomService.setAdminOffline(room); // ✅ Update DB
      }

      await this.broadcastUsersInRoom(room);
    }
    // cleanup transport + media + flags (giữ nguyên)
    const t = this.transports.get(socket.id) || {};
    t.sendTransport?.close?.();
    t.recvTransport?.close?.();
    this.transports.delete(socket.id);

    (this.socketProducers.get(socket.id) || []).forEach(p => p.close());
    this.socketProducers.delete(socket.id);

    (this.socketConsumers.get(socket.id) || []).forEach(c => c.close());
    this.socketConsumers.delete(socket.id);

    const ffmpeg: any = socket.data.ffmpeg;
    if (ffmpeg) ffmpeg.kill('SIGKILL');
    this.audioService.removeClient(socket.id);

    this.transportConnectedFlags.delete(socket.id);
    this.recvConnectedFlags.delete(socket.id);
  }


  @SubscribeMessage('getRouterRtpCapabilities')
  onGetRtp(@MessageBody() _: any, @ConnectedSocket() socket: Socket) {
    const router = this.mediasoupService.getRouter();
    return router.rtpCapabilities; // ✅ Đây là cách NestJS trả về callback đúng
  }

  @SubscribeMessage('createTransport')
  async onCreateTransport(
    @MessageBody() _: any,
    @ConnectedSocket() socket: Socket,
  ) {
    const router = this.mediasoupService.getRouter();
    const localIp = this.mediasoupService.getLocalIp();
    const announcedIp = process.env.MEDIASOUP_ANNOUNCED_IP || localIp;
    socket.emit('log-announced-ip', announcedIp);

    const sendTransport = await router.createWebRtcTransport({
      listenIps: [{ ip: '0.0.0.0', announcedIp }],
      enableUdp: true,
      enableTcp: true,
      preferUdp: true,
    });

    const recvTransport = await router.createWebRtcTransport({
      listenIps: [{ ip: '0.0.0.0', announcedIp }],
      enableUdp: true,
      enableTcp: true,
      preferUdp: true,
    });

    this.transports.set(socket.id, { sendTransport, recvTransport });

    // ✅ TRẢ VỀ trực tiếp — NestJS sẽ gọi callback phía client
    return {
      id: sendTransport.id,
      iceParameters: sendTransport.iceParameters,
      iceCandidates: sendTransport.iceCandidates,
      dtlsParameters: sendTransport.dtlsParameters,
    };
  }

  @SubscribeMessage('connectTransport')
  async onConnectTransport(
    @MessageBody() { dtlsParameters }: any,
    @ConnectedSocket() socket: Socket,
  ) {
    const t = this.transports.get(socket.id);
    if (!t?.sendTransport) return { error: 'sendTransport not found' };

    if (this.transportConnectedFlags.get(socket.id)) {
      return { status: 'already connected' };
    }

    await t.sendTransport.connect({ dtlsParameters });
    this.transportConnectedFlags.set(socket.id, true);

    // ✅ return để client-side callback được gọi
    return { status: 'ok' };
  }

  @SubscribeMessage('connectRecvTransport')
  async onConnectRecvTransport(
    @MessageBody() { dtlsParameters }: any,
    @ConnectedSocket() socket: Socket,
  ) {
    const t = this.transports.get(socket.id);
    if (!t?.recvTransport) return { error: 'recvTransport not found' };

    if (this.recvConnectedFlags.get(socket.id)) {
      return { status: 'already connected' };
    }

    await t.recvTransport.connect({ dtlsParameters });
    this.recvConnectedFlags.set(socket.id, true);

    return { status: 'ok' };
  }

  @SubscribeMessage('produce')
  async onProduce(
    @MessageBody() { kind, rtpParameters }: any,
    @ConnectedSocket() socket: Socket,
  ) {
    const t = this.transports.get(socket.id);
    if (!t?.sendTransport) return { error: 'No sendTransport found' };

    const producer = await t.sendTransport.produce({ kind, rtpParameters });
    producer.appData = { userId: socket.id }; 
    let producerList = this.socketProducers.get(socket.id);
    if (!producerList) {
      producerList = [];
      this.socketProducers.set(socket.id, producerList);
    }
    producerList.push(producer);

    const room = this.socketRooms.get(socket.id);
    if (room) {
      socket.to(room).emit('new-producer', {
        producerId: producer.id,
        userId: socket.id,
      });
    }

    // ✅ Trả về để callback client hoạt động
    return { id: producer.id };
  }


  @SubscribeMessage('consume')
  async onConsume(
    @MessageBody() { producerId, rtpCapabilities }: any,
    @ConnectedSocket() socket: Socket,
  ) {
    const router = this.mediasoupService.getRouter();
    if (!router.canConsume({ producerId, rtpCapabilities })) {
      return { error: 'Cannot consume this producer with given capabilities' };
    }

    const t = this.transports.get(socket.id);
    if (!t?.recvTransport) {
      return { error: 'No recvTransport found' };
    }

    const consumer = await t.recvTransport.consume({
      producerId,
      rtpCapabilities,
      paused: false,
    });

    let consumerList = this.socketConsumers.get(socket.id);
    if (!consumerList) {
      consumerList = [];
      this.socketConsumers.set(socket.id, consumerList);
    }
    consumerList.push(consumer);

    // ✅ return để callback phía client nhận được
    return {
      id: consumer.id,
      producerId,
      kind: consumer.kind,
      rtpParameters: consumer.rtpParameters,
      transportParams: {
        id: t.recvTransport.id,
        iceParameters: t.recvTransport.iceParameters,
        iceCandidates: t.recvTransport.iceCandidates,
        dtlsParameters: t.recvTransport.dtlsParameters,
      },
    };
  }



  @SubscribeMessage('transcript')
  onTranscript(@MessageBody() text: string, @ConnectedSocket() socket: Socket) {
    const room = this.socketRooms.get(socket.id);
    if (!room) return;

    const adminId = this.roomAdmins.get(room);
    if (adminId !== socket.id) return;

    const words = text.trim().split(/\s+/);
    const shortText = words.slice(-15).join(' ');
    socket.to(room).emit('transcript', shortText);
  }

  @SubscribeMessage('start-transcript')
  onStartTranscript(@ConnectedSocket() socket: Socket) {
    const room = this.socketRooms.get(socket.id);
    if (!room) return;

    if (this.roomAdmins.get(room) === socket.id) {
      socket.to(room).emit('start-transcript');
    }
  }

  @SubscribeMessage('stop-transcript')
  onStopTranscript(@ConnectedSocket() socket: Socket) {
    const room = this.socketRooms.get(socket.id);
    if (!room) return;

    if (this.roomAdmins.get(room) === socket.id) {
      socket.to(room).emit('stop-transcript');
    }
  }

  @SubscribeMessage('audio-start')
  onAudioStart(@ConnectedSocket() socket: Socket) {
    const room = this.socketRooms.get(socket.id);
    if (!room) return;

    const ffmpeg = this.audioService.createFfmpegProcess((boosted) => {
      this.audioService.broadcast(socket.id, boosted);
    });

    this.audioService.handleNewClient(socket.id, room, (data) => {
      socket.emit('audio-boosted', data);
    });

    socket.data.ffmpeg = ffmpeg;
  }

  @SubscribeMessage('audio-stream')
  onAudioStream(@MessageBody() chunk: Buffer, @ConnectedSocket() socket: Socket) {
    const ffmpeg: any = socket.data.ffmpeg;
    if (ffmpeg?.stdin.writable) {
      ffmpeg.stdin.write(chunk);
    }
  }

  @SubscribeMessage('audio-stop')
  onAudioStop(@ConnectedSocket() socket: Socket) {
    const ffmpeg: any = socket.data.ffmpeg;
    if (ffmpeg) {
      ffmpeg.kill();
    }
    this.audioService.removeClient(socket.id);
  }

    // ✅ KẾT THÚC: Ping giữ alive
  @SubscribeMessage('ping')
  handlePing(@ConnectedSocket() socket: Socket) {
    this.logger.log(`❤️ Ping từ ${socket.id}`);
    return { pong: true };
  }

}
