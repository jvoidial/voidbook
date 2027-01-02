import React from 'react';
import { Text } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useApp } from '../context/AppContext';
import { theme as T } from '../theme';

// Hashtags and mentions were rendered as coloured text that did nothing when
// tapped, which reads as a broken link. This tokenises the body once and gives
// the tokens a destination:
//   #tag    -> the Hashtag screen
//   @handle -> that user's profile when the handle is known, otherwise Search
//              pre-filled with the handle (the profile list is capped at 500
//              rows, so a valid mention can legitimately be missing).
const TOKEN = /([#@][A-Za-z0-9_]{1,30})/g;

export default function RichText({ children, style, linkStyle, numberOfLines }) {
  const nav = useNavigation();
  const { state } = useApp();

  const openTag = (tag) => nav.push('Hashtag', { tag });

  const openMention = (raw) => {
    const handle = raw.replace(/^@/, '').toLowerCase();
    const found = (state.users || []).find(
      (u) => String(u.handle || '').replace(/^@/, '').toLowerCase() === handle,
    );
    if (found) nav.push('UserProfile', { userId: found.id });
    // Search lives in the tab navigator, so name the tab explicitly: pushing
    // 'Search' from a stack screen would find nothing.
    else nav.navigate('MainTabs', { screen: 'Search', params: { q: raw } });
  };

  const text = String(children ?? '');
  const parts = text.split(TOKEN);

  return (
    <Text style={style} numberOfLines={numberOfLines}>
      {parts.map((part, i) => {
        if (/^#[A-Za-z0-9_]{1,30}$/.test(part)) {
          return (
            <Text key={i} style={linkStyle} onPress={() => openTag(part)}>
              {part}
            </Text>
          );
        }
        if (/^@[A-Za-z0-9_]{1,30}$/.test(part)) {
          return (
            <Text key={i} style={linkStyle} onPress={() => openMention(part)}>
              {part}
            </Text>
          );
        }
        return part;
      })}
    </Text>
  );
}

export const linkColor = T.link;
