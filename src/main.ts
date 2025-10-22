import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { Logger } from '@nestjs/common';
import * as dotenv from 'dotenv';

dotenv.config();

async function bootstrap() {
  // ❌ Bỏ ensureCertificates() vì không cần HTTPS

  // ✅ Tạo app HTTP
  const app = await NestFactory.create(AppModule, {
    logger: ['error', 'warn', 'log'],
  });
  
  app.enableCors({
    origin: ["https://dev-streaming.dhte.vn", "http://localhost:3000"],
    credentials: true,
  });
  
  const host = process.env.HOST || '0.0.0.0';
  const port = process.env.PORT || 3000;

  Logger.log('Starting Microservices');
  Logger.log('Microservices started');

  await app.listen(port, host);
  Logger.log(`🚀 HTTP Server is running on: http://${host}:${port}`);
  Logger.log(`🔌 WebSocket Server should be available on: ws://${host}:${port}`);
  Logger.log(`📡 Socket.IO endpoint: http://${host}:${port}/socket.io/`);
}
bootstrap();