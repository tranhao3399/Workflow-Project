export interface JwtPayload {
  sub: string;
  sid: string;
  email: string;
  passwordVersion?: number;
}
