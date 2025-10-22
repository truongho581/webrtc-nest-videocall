import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Room, RoomDocument } from './room.schema';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';

@Injectable()
export class RoomService {
  constructor(
    @InjectModel(Room.name) private roomModel: Model<RoomDocument>,
  ) {}

  async createRoom(roomId: string, password: string) {
    const existing = await this.roomModel.findOne({ roomId });
    if (existing) throw new Error('Room already exists');
    const hashedPassword = await bcrypt.hash(password, 10);

    const rawAdminCode = randomBytes(3).toString('hex'); // ví dụ: "a1b2c3"
    const rawUserCode = randomBytes(3).toString('hex');

    const hashedAdmin = await bcrypt.hash(rawAdminCode, 10);
    const hashedUser  = await bcrypt.hash(rawUserCode, 10);

    await this.roomModel.create({
      roomId,
      password: hashedPassword,
      isActive: true,
      participants: [],
      pendingRequests: [],
      adminCode: hashedAdmin, // lưu dạng hash
      userCode: hashedUser,
    });

    // Trả lại mã gốc (dạng rõ) để hiện trên UI
    return {
      adminCode: rawAdminCode,
      userCode: rawUserCode,
    };
  }

  async verifyRoom(roomId: string, password: string) {
    const room = await this.roomModel.findOne({ roomId });
    if (!room) throw new Error('Room not found');
    if (!room.password) throw new Error('Room has no password set');

    const ok = await bcrypt.compare(password, room.password);
    if (!ok) throw new Error('Incorrect password');

    return { success: true, roomId };
  }
  
  async addParticipant(roomId: string, userId: string, userName: string) {
    const room = await this.roomModel.findOne({ roomId });

    const alreadyExists = room?.participants?.some(
      (p) => p.userId === userId,
    );

    if (alreadyExists) return;

    return this.roomModel.updateOne(
      { roomId },
      {
        $push: { participants: { userId, userName } },
        $set: { isActive: true },
      },
    );
  }

  
  async removeParticipant(roomId: string, userId: string) {
    const updated = await this.roomModel.updateOne(
      { roomId },
      { $pull: { participants: { userId } } },
    );

    const room = await this.roomModel.findOne({ roomId });
    if (room && room.participants.length === 0) {
      room.isActive = false;
      await room.save();
    }

    return updated;
  }
//-----------------------------------------------------------------------
  async addPendingRequest(roomId: string, userId: string, userName: string) {
    await this.roomModel.updateOne(
      { roomId },
      { $pull: { pendingRequests: { userId } } }
    );

    return this.roomModel.updateOne(
      { roomId },
      { $push: { pendingRequests: { userId, userName } } }
    );
  }


  async removePendingRequest(roomId: string, userId: string) {
    return this.roomModel.updateOne(
      { roomId },
      {
        $pull: {
          pendingRequests: { userId },
        },
      },
    );
  }

  async getPendingRequests(roomId: string) {
    const room = await this.roomModel.findOne({ roomId });
    return room?.pendingRequests || [];
  }

  async getRoom(roomId: string) {
    return this.roomModel.findOne({ roomId });
  }

  async getAllRooms() {
    return this.roomModel.find().sort({ createdAt: -1 });
  }

  async getRoomWithCodes(roomId: string) {
    return this.roomModel.findOne({ roomId }).select('+adminCode +userCode');
  }

  async setAdminUserId(roomId: string, userId: string) {
    await this.roomModel.updateOne({ roomId }, { adminUserId: userId });
  }
  
  async setAdminOnline(roomId: string) {
    return this.roomModel.updateOne(
      { roomId },
      { $set: { adminOnline: true } },
    );
  }

  async setAdminOffline(roomId: string) {
    return this.roomModel.updateOne(
      { roomId },
      { $set: { adminOnline: false } },
    );
  }

}
