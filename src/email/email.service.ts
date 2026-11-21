import { Injectable, Optional } from '@nestjs/common';
import { MailerService } from '@nestjs-modules/mailer';
import { QueuesService } from '../queues/queues.service';

@Injectable()
export class EmailService {
  constructor(
    private readonly mailer: MailerService,
    @Optional() private readonly queuesService?: QueuesService,
  ) {}

  private async dispatch(to: string, subject: string, html: string, kind: string): Promise<void> {
    if (this.queuesService?.enabled) {
      const queued = await this.queuesService.enqueueEmail({ to, subject, html, kind });
      if (queued) return;
    }
    await this.mailer.sendMail({ to, subject, html });
  }

  async sendWelcomeEmail(to: string, name?: string) {
    const subject = '🎉 Welcome to MinMart!';
    const html =
      `<h2>Hi${name ? ' ' + name : ''}, 👋</h2>` +
      `<p>Thanks for joining <strong>MinMart</strong>! We're excited to have you.</p>` +
      `<h3>What you can do:</h3>` +
      `<ul>` +
      `<li>Browse thousands of products</li>` +
      `<li>Track your orders in real-time</li>` +
      `<li>Get exclusive deals and discounts</li>` +
      `</ul>` +
      `<p>Happy shopping! 🛒</p>` +
      `<p>— The MinMart Team</p>`;

    await this.dispatch(to, subject, html, 'welcome');
  }

  async sendPasswordResetEmail(to: string, name?: string, resetUrl?: string) {
    const subject = '🔐 MinMart - Password Reset Request';
    const html =
      `<h2>Hi${name ? ' ' + name : ''},</h2>` +
      `<p>You requested a password reset. Click the link below to reset your password:</p>` +
      `<p><a href="${resetUrl}" style="display:inline-block;padding:12px 24px;background:#4F46E5;color:white;text-decoration:none;border-radius:8px;">Reset Password</a></p>` +
      `<p>This link expires in 30 minutes.</p>` +
      `<p>If you didn't request this, please ignore this email.</p>` +
      `<p>— The MinMart Team</p>`;

    await this.dispatch(to, subject, html, 'password-reset');
  }

  async sendOrderConfirmationEmail(to: string, name: string, orderNumber: string, total: number) {
    const subject = `✅ MinMart - Order ${orderNumber} Confirmed`;
    const html =
      `<h2>Hi ${name},</h2>` +
      `<p>Your order <strong>#${orderNumber}</strong> has been confirmed!</p>` +
      `<p><strong>Total:</strong> ৳${total.toFixed(2)}</p>` +
      `<p>We'll notify you when your order is on its way.</p>` +
      `<p>— The MinMart Team</p>`;

    await this.dispatch(to, subject, html, 'order-confirmation');
  }

  async sendPaymentSuccessEmail(to: string, name: string, orderNumber: string, amount: number) {
    const subject = `💳 MinMart - Payment Received for Order ${orderNumber}`;
    const html =
      `<h2>Hi ${name},</h2>` +
      `<p>We've received your payment of <strong>৳${amount.toFixed(2)}</strong> for order <strong>#${orderNumber}</strong>.</p>` +
      `<p>Your order is now being processed.</p>` +
      `<p>— The MinMart Team</p>`;

    await this.dispatch(to, subject, html, 'payment-success');
  }

  async sendDeliveryUpdateEmail(to: string, name: string, orderNumber: string, status: string) {
    const subject = `🚚 MinMart - Order ${orderNumber} Update`;
    const html =
      `<h2>Hi ${name},</h2>` +
      `<p>Your order <strong>#${orderNumber}</strong> status has been updated to: <strong>${status}</strong></p>` +
      `<p>— The MinMart Team</p>`;

    await this.dispatch(to, subject, html, 'delivery-update');
  }

  /**
   * B7b-2: a plain security notice (new-device sign-in, failed sign-in
   * attempts). Every inserted value is HTML-escaped.
   */
  async sendSecurityNotice(to: string, subject: string, lines: string[], name?: string) {
    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const html =
      `<p>Hello${name ? ' ' + esc(name) : ''},</p>` +
      lines.map((l) => `<p>${esc(l)}</p>`).join('') +
      `<p>— MinMart security</p>`;
    await this.dispatch(to, `MinMart — ${subject}`, html, 'security-notice');
  }

  async sendLoginNotice(to: string, name?: string) {
    await this.dispatch(
      to,
      '🔔 MinMart - New Login Detected',
      `<p>Hello${name ? ' ' + name : ''}, you've just logged in to your MinMart account.</p>`,
      'login-notice',
    );
  }
}
