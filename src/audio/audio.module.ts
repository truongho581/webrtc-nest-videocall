import { Module } from '@nestjs/common';
import { AudioService } from './audio.service';

@Module({
  providers: [AudioService],
  exports: [AudioService], // ✅ THÊM DÒNG NÀY
})
export class AudioModule {}
