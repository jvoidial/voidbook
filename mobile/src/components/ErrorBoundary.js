import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Image } from 'react-native';
import { theme as T } from '../theme';

// React unmounts the whole tree when a render throws, which in a release build is
// a blank screen with no way back. These boundaries keep something on screen and
// offer a way out instead.

function Panel({ title, body, onRetry, onBack, full }) {
  return (
    <View style={[S.wrap, full ? S.wrapFull : S.wrapInline]}>
      <Image source={require('../../assets/raven.png')} style={S.mark} resizeMode="contain" />
      <Text style={S.title}>{title}</Text>
      <Text style={S.body}>{body}</Text>
      <View style={S.row}>
        {onBack && (
          <TouchableOpacity style={[S.btn, S.ghost]} onPress={onBack}>
            <Text style={S.ghostT}>Back</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity style={S.btn} onPress={onRetry}>
          <Text style={S.btnT}>Try again</Text>
        </TouchableOpacity>
      </View>
      {full && <Text style={S.foot}>If this keeps happening, close and reopen sqawk.</Text>}
    </View>
  );
}

function detail(error) {
  const m = error?.message || String(error || '');
  return m.length > 160 ? `${m.slice(0, 157)}…` : m;
}

// App-level: catches a crash anywhere, including in the providers.
export class ErrorBoundary extends React.Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('sqawk crashed:', error, info?.componentStack);
  }

  retry = () => this.setState({ error: null });

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <Panel
        full
        title="Something went wrong"
        body={detail(this.state.error)}
        onRetry={this.retry}
      />
    );
  }
}

// Screen-level: a broken screen shows a card and keeps the tabs usable, instead of
// taking the whole app down with it.
export function withScreenBoundary(Screen, label) {
  return class ScreenBoundary extends React.Component {
    state = { error: null };

    static getDerivedStateFromError(error) {
      return { error };
    }

    componentDidCatch(error, info) {
      console.error(`sqawk screen "${label}" crashed:`, error, info?.componentStack);
    }

    retry = () => this.setState({ error: null });

    back = () => {
      const nav = this.props?.navigation;
      if (nav?.canGoBack?.()) nav.goBack();
      else this.retry();
    };

    render() {
      if (!this.state.error) return <Screen {...this.props} />;
      return (
        <Panel
          title="This screen could not load"
          body={detail(this.state.error)}
          onRetry={this.retry}
          onBack={this.props?.navigation ? this.back : undefined}
        />
      );
    }
  };
}

const S = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: T.bg, alignItems: 'center', justifyContent: 'center', padding: 32 },
  wrapFull: {},
  wrapInline: {},
  mark: { width: 56, height: 56, marginBottom: 18, opacity: 0.9 },
  title: { color: T.text, fontSize: 22, fontWeight: '900', textAlign: 'center' },
  body: { color: T.muted, fontSize: 13, lineHeight: 19, textAlign: 'center', marginTop: 10 },
  row: { flexDirection: 'row', gap: 10, marginTop: 24 },
  btn: { backgroundColor: T.accent, paddingVertical: 13, paddingHorizontal: 26, borderRadius: 999 },
  btnT: { color: '#000', fontWeight: '800', fontSize: 15 },
  ghost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: T.border },
  ghostT: { color: T.text, fontWeight: '700', fontSize: 15 },
  foot: { color: T.muted, fontSize: 12, marginTop: 20, textAlign: 'center' },
});
