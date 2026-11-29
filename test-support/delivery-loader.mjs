export function resolve(specifier, context, next) {
  if (specifier === './groups.js' && context.parentURL?.endsWith('/@whiskeysockets/baileys/lib/Socket/messages-send.js')) {
    return { url: 'data:text/javascript,export const makeGroupsSocket = config => config.testTransport', shortCircuit: true };
  }
  return next(specifier, context);
}
