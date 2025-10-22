import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type RoomDocument = Room & Document;

@Schema({ timestamps: true })
export class Room {
  @Prop({ required: true, unique: true })
  roomId: string;

  @Prop({ required: true })
  password: string;

  @Prop({ default: true })
  isActive: boolean;

  @Prop({ required: true, select: false })
  adminCode: string;

  @Prop({ required: true, select: false })
  userCode: string;

  @Prop({
    type: [{ userId: String, userName: String }],
    default: [],
  })
  participants: { userId: string; userName: string }[];

  @Prop()
  adminUserId: string;

    // ✅ New: trạng thái online của admin
  @Prop({ default: false })
  adminOnline: boolean;

  @Prop({
    type: [{ userId: String, userName: String }],
    default: [],
  })
  pendingRequests: { userId: string; userName: string }[];

}

export const RoomSchema = SchemaFactory.createForClass(Room);
