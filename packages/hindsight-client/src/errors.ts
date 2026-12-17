export class HindsightError extends Error {
  readonly operation: string;
  readonly bankId: string | undefined;
  readonly status: number | undefined;

  constructor(args: { operation: string; message: string; bankId?: string; status?: number; cause?: unknown }) {
    super(args.message, { cause: args.cause });
    this.name = "HindsightError";
    this.operation = args.operation;
    this.bankId = args.bankId;
    this.status = args.status;
  }
}
