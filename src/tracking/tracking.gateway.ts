import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TrackingLog } from './entities/tracking-log.entity';

@WebSocketGateway({
  cors: { origin: '*' },
  namespace: '/tracking',
})
export class TrackingGateway {
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(TrackingGateway.name);

  constructor(
    @InjectRepository(TrackingLog)
    private readonly trackingLogRepo: Repository<TrackingLog>,
  ) {}

  handleConnection(client: Socket) {
    this.logger.log(`Client connected: ${client.id}`);
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  /**
   * Customer joins a room to track their order
   */
  @SubscribeMessage('track_order')
  handleTrackOrder(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { orderId: number },
  ) {
    const room = `order_${data.orderId}`;
    client.join(room);
    this.logger.log(`Client ${client.id} joined room ${room}`);
    return { event: 'tracking_started', data: { orderId: data.orderId } };
  }

  /**
   * Delivery agent sends location update
   */
  @SubscribeMessage('update_location')
  async handleLocationUpdate(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { deliveryId: number; orderId: number; latitude: number; longitude: number },
  ) {
    // Save to database
    const log = this.trackingLogRepo.create({
      delivery: { id: data.deliveryId } as any,
      latitude: data.latitude,
      longitude: data.longitude,
    });
    await this.trackingLogRepo.save(log);

    // Broadcast to all clients tracking this order
    const room = `order_${data.orderId}`;
    this.server.to(room).emit('location_update', {
      latitude: data.latitude,
      longitude: data.longitude,
      timestamp: new Date().toISOString(),
    });

    return { event: 'location_saved' };
  }
}
