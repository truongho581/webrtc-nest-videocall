import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import * as fs from 'fs';
import * as selfsigned from 'selfsigned';
import { Logger } from '@nestjs/common';
import * as dotenv from 'dotenv';
dotenv.config();

function ensureCertificates() {
  if (!fs.existsSync('key.pem') || !fs.existsSync('cert.pem')) {
    const attrs = [{ name: 'commonName', value: 'localhost' }];
    const pems = selfsigned.generate(attrs, { days: 365 });
    fs.writeFileSync('key.pem', pems.private);
    fs.writeFileSync('cert.pem', pems.cert);
    console.log('✅ Đã tạo key.pem và cert.pem tự động.');
  }
}


async function bootstrap() {
  ensureCertificates();

  const httpsOptions = {
    key: fs.readFileSync('key.pem'),
    cert: fs.readFileSync('cert.pem'),
  };

  const app = await NestFactory.create(AppModule, {
    httpsOptions,
  });

  const host = process.env.HOST || '0.0.0.0';
  const port = process.env.PORT || 3000;

  Logger.log('Starting Microservices');
  Logger.log('Microservices started');

  await app.listen(port, host);
  Logger.log(`🚀 Application is running on: https://localhost:${port}`);
}
bootstrap();
