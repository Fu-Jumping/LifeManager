declare module 'katex' {
  export interface KatexOptions {
    displayMode?: boolean;
    throwOnError?: boolean;
    errorColor?: string;
    strict?: boolean | 'ignore' | 'warn' | 'error';
    trust?: boolean;
    output?: 'html' | 'mathml' | 'htmlAndMathml';
  }

  export interface KatexApi {
    renderToString: (tex: string, options?: KatexOptions) => string;
  }

  const katex: KatexApi;
  export default katex;
}

declare module 'katex/dist/katex.min.css';
