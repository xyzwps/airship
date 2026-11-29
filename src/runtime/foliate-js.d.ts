/**
 * foliate-js ships no types; only the surface we actually use is declared here.
 * Deliberately unknown/loose: it is an external library and its internals must not leak
 * into our types — the real shape is narrowed by usage in ReaderView's FoliateView interface.
 */
declare module 'foliate-js/view.js' {
  export class ResponseError extends Error {}
  export class NotFoundError extends Error {}
  export class UnsupportedTypeError extends Error {}
  export const makeBook: (file: unknown) => Promise<unknown>
  export class View extends HTMLElement {}
}

declare module 'foliate-js/epub.js' {
  export class EPUB {
    constructor(loader: unknown)
    init(): Promise<unknown>
  }
}

declare module 'foliate-js/mobi.js' {
  export const isMOBI: (file: unknown) => Promise<boolean>
  export class MOBI {
    constructor(options: { unzlib: (data: Uint8Array) => Uint8Array })
    open(file: unknown): Promise<unknown>
  }
}
