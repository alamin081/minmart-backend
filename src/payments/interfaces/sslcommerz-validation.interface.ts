/**
 * Response from the SSLCommerz Order Validation API
 * (validator/api/validationserverAPI.php), reached with the `val_id`
 * that the gateway sends to our callback.
 *
 * This is the ONLY trustworthy account of what happened: it is fetched
 * by us, from the gateway, over TLS, authenticated with our store
 * credentials. The callback body itself is attacker-controllable — the
 * callback routes are @Public() by necessity — so nothing from it may
 * drive a state change on its own.
 */
export interface SslCommerzValidationResponse {
  /**
   * 'VALID' or 'VALIDATED' mean the gateway confirms a completed
   * payment. 'INVALID_TRANSACTION' means the val_id is not recognised.
   * 'FAILED' means the transaction did not complete.
   */
  status?: string;
  /** Our transaction id, echoed by the gateway. Must match the payment row. */
  tran_id?: string;
  /** Settled amount in the store currency. */
  amount?: string | number;
  /** Store currency, e.g. 'BDT'. */
  currency?: string;
  /** The validation id we queried with. */
  val_id?: string;
  /** Gateway-side bank transaction id, useful for reconciliation. */
  bank_tran_id?: string;
  card_type?: string;
  risk_level?: string | number;
  risk_title?: string;
  /** Present when the gateway rejects the query. */
  error?: string;
  [key: string]: unknown;
}

/** Validation statuses that mean "the money was actually taken". */
export const SSLCOMMERZ_VALID_STATUSES = ['VALID', 'VALIDATED'] as const;

/**
 * Shape a transaction id must have to be used in a gateway query.
 *
 * sslcommerz-lts builds its validation URL by raw string concatenation
 * (api/payment-controller.js:27) with no encoding, so a value taken
 * from an untrusted callback must be proven safe before it is passed
 * in. Our own ids are produced as `TXN-<millis>-<6 base36 chars>`.
 */
export const SAFE_GATEWAY_TOKEN = /^[A-Za-z0-9_-]{1,100}$/;
