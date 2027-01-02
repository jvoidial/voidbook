// Web stand-in for @stripe/stripe-react-native, swapped in by metro.config.js.
// The native SDK deep-imports React Native internals, so it cannot be bundled for
// web at all; a card is collected in the iOS/Android app instead.
export const StripeProvider = ({ children }) => children;
export const useStripe = () => ({ initPaymentSheet: null, presentPaymentSheet: null });
export default { StripeProvider, useStripe };
