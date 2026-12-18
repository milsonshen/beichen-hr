export class AppError extends Error {
  status: number;
  code: string;
  details?: any;
  constructor(status: number, code: string, message: string, details?: any) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (code: string, message?: string, details?: any) =>
  message === undefined ? new AppError(400, 'BAD_REQUEST', code, details) : new AppError(400, code, message, details);
export const unauthorized = (message = '登录已失效，请重新登录') => new AppError(401, 'UNAUTHENTICATED', message);
export const forbidden = (message = '没有权限执行此操作') => new AppError(403, 'FORBIDDEN', message);
export const notFound = (what = '资源') => new AppError(404, 'NOT_FOUND', `${what}不存在`);
export const conflict = (message: string, code = 'CONFLICT') => new AppError(409, code, message);
