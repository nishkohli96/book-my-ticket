export enum SessionRevocationReason {
  LOGOUT = 'logout',
  DEVICE_LIMIT = 'device_limit',
  PASSWORD_RESET = 'password_reset',
  ACCOUNT_DEACTIVATED = 'account_deactivated',
}

/** Device details recorded with a session; all optional, none trusted for auth. */
export type SessionDeviceInfo = {
  deviceId?: string | null;
  deviceName?: string | null;
  deviceType?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
};
