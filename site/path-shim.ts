/** Browser stand-in for the handful of node:path calls svg2ttf makes. */
export const join = (...parts: string[]): string => parts.join('/')
export const basename = (input: string): string =>
  input.split('/').pop() ?? input
export default { join, basename }
