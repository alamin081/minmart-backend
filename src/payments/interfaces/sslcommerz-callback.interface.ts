/**
 * Body posted by SSLCommerz to the success / fail / cancel / IPN
 * callbacks. The gateway sends many more fields than we read, and the
 * whole body is persisted to `Payment.gateway_response`, so unknown
 * keys are allowed — but the ones we actually destructure are named.
 *
 * Treat every field as untrusted: it arrives on a @Public() route.
 */
export interface SslCommerzCallbackBody {
  /** Our transaction id, echoed back by the gateway. */
  tran_id?: string;
  /** Gateway validation id, used for server-side verification. */
  val_id?: string;
  amount?: string | number;
  status?: string;
  [key: string]: unknown;
}
