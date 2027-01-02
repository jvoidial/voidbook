import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { theme as T } from '../theme';

// A profile is badged if any flag is set. `verified` predates the monetization
// work; `is_verified` is what the admin panel and SQL grant; `is_premium` is what
// a paid purchase grants. Reading all three means a checkmark can never disappear
// because one column lagged behind — and, before `is_premium` was read here,
// paying for Premium showed no badge at all.
export const isVerified = (u) => !!(u?.is_verified || u?.verified || u?.is_premium);

export default function BlueCheck({ user, size = 15, style }) {
  if (!isVerified(user)) return null;
  return <Ionicons name="checkmark-circle" size={size} color={T.link} style={style} />;
}
