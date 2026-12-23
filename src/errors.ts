export class AppError extends Error {
  status: number;
  type: string;
  constructor(status: number, type: string) { super(type); this.status = status; this.type = type; }
}
