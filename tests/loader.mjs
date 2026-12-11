export function resolve(specifier, context, defaultResolve) {
  if (specifier === "/utils/table-utils.js") {
    return defaultResolve(
      new URL("../pages/utils/table-utils.js", import.meta.url).href,
      context,
      defaultResolve,
    );
  }
  return defaultResolve(specifier, context, defaultResolve);
}
