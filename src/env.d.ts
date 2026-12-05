declare module '*.shadow.css' {
  const text: string;
  export default text;
}

/** A list feed bundled into a dev build (scripts/build.ts); empty in production. */
declare const ELEVEN_DEV_FEED: string;

declare module '*.css';
declare module '*.svg' {
  const markup: string;
  export default markup;
}
