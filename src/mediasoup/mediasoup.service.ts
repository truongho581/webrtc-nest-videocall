// src/mediasoup/mediasoup.service.ts
import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import * as mediasoup from 'mediasoup';

@Injectable()
export class MediasoupService implements OnModuleInit {
  private logger = new Logger(MediasoupService.name);
  private worker: mediasoup.types.Worker;
  private router: mediasoup.types.Router;

  async onModuleInit() {
    this.logger.log('🛰️ Đang khởi tạo mediasoup worker...');
    this.worker = await mediasoup.createWorker({
      rtcMinPort: 20000,
      rtcMaxPort: 20200,
    });

    this.worker.on('died', () => {
      this.logger.error('❌ Worker died!');
      process.exit(1);
    });

    this.router = await this.worker.createRouter({
      mediaCodecs: [
        {
          kind: 'audio',
          mimeType: 'audio/opus',
          clockRate: 48000,
          channels: 2,
        },
        {
          kind: 'video',
          mimeType: 'video/VP8',
          clockRate: 90000,
          parameters: {},
        },
      ],
    });

    this.logger.log('✅ Mediasoup worker & router đã sẵn sàng.');
  }

  getWorker() {
    return this.worker;
  }

  getRouter() {
    return this.router;
  }

  getLocalIp() {
    const interfaces = require("os").networkInterfaces();
    for (const name in interfaces) {
      for (const iface of interfaces[name]) {
        if (!name.toLowerCase().includes("wi-fi")) continue;
        if (iface.family === "IPv4" && !iface.internal) {
          return iface.address;
        }
      }
    }
    console.warn("⚠️ Không tìm thấy IP 192.168.1.x, fallback 127.0.0.1");
    return "127.0.0.1";
  }
}
