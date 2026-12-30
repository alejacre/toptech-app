declare module 'gibberish-detective' {
  interface Detective {
    detect(text: string): boolean;
    set(options: Record<string, unknown>): void;
  }
  function factory(options?: Record<string, unknown>): Detective;
  export = factory;
}
