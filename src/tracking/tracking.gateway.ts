import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { TrackingLog } from './entities/tracking-log.entity';

@WebSocketGateway({
  cors: { origin: process.env.FRONTEND_URL || 'http://localhost:4000', credentials: true },
  namespace: '/tracking',
})
export class TrackingGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(TrackingGateway.name);
  private agentSockets: Map<number, string> = new Map();

  constructor(
    @InjectRepository(TrackingLog)
    private readonly trackingLogRepo: Repository<TrackingLog>,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async handleConnection(client: Socket) {
    try {
      const authHeader = client.handshake.headers.authorization || client.handshake.auth?.token;
      if (!authHeader) {
        throw new UnauthorizedException('Missing token');
      }

      const token = authHeader.replace('Bearer ', '');
      const payload = await this.jwtService.verifyAsync(token, {
        secret: this.configService.get<string>('JWT_SECRET'),
      });

      client.data.user = payload;
      this.logger.log(`Client connected: ${client.id} (User: ${payload.sub})`);

      if (payload.role === 'DELIVERY_AGENT') {
        this.agentSockets.set(payload.sub, client.id);
      }
    } catch (error) {
      this.logger.warn(`Connection rejected: ${client.id} - ${error.message}`);
      client.disconnect();
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
    const userId = client.data.user?.sub;
    if (userId && this.agentSockets.get(userId) === client.id) {
      this.agentSockets.delete(userId);
    }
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
    const user = client.data.user;
    if (!user || user.role !== 'DELIVERY_AGENT') {
      return { event: 'error', data: { message: 'Unauthorized: Only delivery agents can update location' } };
    }

    if (!data.deliveryId || !data.orderId || !data.latitude || !data.longitude) {
      return { event: 'error', data: { message: 'Invalid payload' } };
    }

    try {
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
    } catch (e) {
      this.logger.error(`Failed to update location: ${e.message}`);
      return { event: 'error', data: { message: 'Failed to save location' } };
    }
  }
}
