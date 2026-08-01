/// <reference types="vite/client" />

// Vite `?raw` imports resolve to the file contents as a string.
declare module '*?raw' {
  const content: string
  export default content
}
