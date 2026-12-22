export interface RecordedCommand {
  command: string;
  method?: string;
  path?: string;
}

export type MockHandler = (
  cmd: string,
  args: Record<string, unknown>
) => unknown | Promise<unknown>;

export class TauriMockController {
  public readonly calls: RecordedCommand[] = [];
  private handlers: MockHandler[] = [];

  record(cmd: string, args: Record<string, unknown> = {}) {
    const entry: RecordedCommand = { command: cmd };
    if (cmd === "canvas_request" || cmd === "canvas_get_all_pages") {
      entry.method = typeof args.method === "string" ? args.method : "GET";
      entry.path = typeof args.path === "string" ? args.path : "";
    }
    this.calls.push(entry);
  }

  countByCommand(command: string): number {
    return this.calls.filter((c) => c.command === command).length;
  }

  countByPath(pathSubstring: string): number {
    return this.calls.filter((c) => c.path && c.path.includes(pathSubstring)).length;
  }

  clearCalls() {
    this.calls.length = 0;
  }

  pushHandler(handler: MockHandler) {
    this.handlers.unshift(handler);
  }

  resetHandlers() {
    this.handlers = [];
  }

  async invoke<T = unknown>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
    this.record(cmd, args);
    for (const handler of this.handlers) {
      const result = await handler(cmd, args);
      if (result !== undefined) {
        return result as T;
      }
    }
    throw new Error(`Unhandled mocked Tauri command: ${cmd}`);
  }
}

export function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export function delay<T>(ms: number, value: T): Promise<T> {
  return new Promise((resolve) => {
    setTimeout(() => resolve(value), ms);
  });
}
