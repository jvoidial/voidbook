import React from 'react';
import { View, ActivityIndicator } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { NavigationContainer, DarkTheme } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';

import { useAuth } from './context/AuthContext';
import { useApp } from './context/AppContext';
import { theme as T } from './theme';

import WelcomeScreen from './screens/auth/WelcomeScreen';
import SignInScreen from './screens/auth/SignInScreen';
import SignUpScreen from './screens/auth/SignUpScreen';
import ResetPasswordScreen from './screens/auth/ResetPasswordScreen';
import FeedScreen from './screens/FeedScreen';
import SearchScreen from './screens/SearchScreen';
import LocalScreen from './screens/LocalScreen';
import MarketplaceScreen from './screens/MarketplaceScreen';
import MessagesScreen from './screens/MessagesScreen';
import ProfileScreen from './screens/ProfileScreen';
import SettingsScreen from './screens/SettingsScreen';
import PostDetailScreen from './screens/PostDetailScreen';
import UserProfileScreen from './screens/UserProfileScreen';
import HashtagScreen from './screens/HashtagScreen';
import SavedScreen from './screens/SavedScreen';
import AdminScreen from './screens/AdminScreen';
import StartLiveScreen from './screens/StartLiveScreen';
import LiveRoomScreen from './screens/LiveRoomScreen';
import WatchScreen from './screens/WatchScreen';
// Used by the hidden "Notifications" tab below. The screen existed but was never
// imported, so the tab rendered an undefined component and crashed on sign-in.
import NotificationsScreen from './screens/NotificationsScreen';
import { withScreenBoundary } from './components/ErrorBoundary';

// A screen that throws must not take the tab bar down with it.
const SafeWelcomeScreen = withScreenBoundary(WelcomeScreen, 'Welcome');
const SafeSignInScreen = withScreenBoundary(SignInScreen, 'SignIn');
const SafeSignUpScreen = withScreenBoundary(SignUpScreen, 'SignUp');
const SafeResetPasswordScreen = withScreenBoundary(ResetPasswordScreen, 'ResetPassword');
const SafeFeedScreen = withScreenBoundary(FeedScreen, 'Feed');
const SafeSearchScreen = withScreenBoundary(SearchScreen, 'Search');
const SafeLocalScreen = withScreenBoundary(LocalScreen, 'Local');
const SafeMarketplaceScreen = withScreenBoundary(MarketplaceScreen, 'Marketplace');
const SafeMessagesScreen = withScreenBoundary(MessagesScreen, 'Messages');
const SafeProfileScreen = withScreenBoundary(ProfileScreen, 'Profile');
const SafeSettingsScreen = withScreenBoundary(SettingsScreen, 'Settings');
const SafePostDetailScreen = withScreenBoundary(PostDetailScreen, 'PostDetail');
const SafeUserProfileScreen = withScreenBoundary(UserProfileScreen, 'UserProfile');
const SafeHashtagScreen = withScreenBoundary(HashtagScreen, 'Hashtag');
const SafeSavedScreen = withScreenBoundary(SavedScreen, 'Saved');
const SafeAdminScreen = withScreenBoundary(AdminScreen, 'Admin');
const SafeStartLiveScreen = withScreenBoundary(StartLiveScreen, 'StartLive');
const SafeLiveRoomScreen = withScreenBoundary(LiveRoomScreen, 'LiveRoom');
const SafeWatchScreen = withScreenBoundary(WatchScreen, 'Watch');
const SafeNotificationsScreen = withScreenBoundary(NotificationsScreen, 'Notifications');

const Tab = createBottomTabNavigator();
const RootStack = createNativeStackNavigator();
const AuthStack = createNativeStackNavigator();

const navTheme = { ...DarkTheme, colors: { ...DarkTheme.colors, background: T.bg, card: T.bg, border: T.border, text: T.text, primary: T.accent } };

const ICONS = {
  Home:        ['home', 'home-outline'], // X uses solid when active
  Search:      ['search', 'search-outline'],
  Watch:       ['play-circle', 'play-circle-outline'],
  Local:       ['storefront', 'storefront-outline'],
  Marketplace: ['pricetags', 'pricetags-outline'],
  Messages:    ['mail', 'mail-outline']
};

function AuthFlow() {
  return (
    <AuthStack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: T.bg } }}>
      <AuthStack.Screen name="Welcome" component={SafeWelcomeScreen} />
      <AuthStack.Screen name="SignIn" component={SafeSignInScreen} />
      <AuthStack.Screen name="SignUp" component={SafeSignUpScreen} />
    </AuthStack.Navigator>
  );
}

function MainTabs() {
  const { state } = useApp();
  const { user } = useAuth();
  const unreadMsgs = (state.conversations || []).reduce((acc, c) => acc + c.messages.filter(m => m.from !== user?.id && !m.read).length, 0);

  return (
    <Tab.Navigator screenOptions={({ route }) => ({
      headerShown: false,
      tabBarStyle: { backgroundColor: T.bg, borderTopColor: T.border, height: 60, paddingBottom: 8, paddingTop: 8 },
      tabBarActiveTintColor: T.text,
      tabBarInactiveTintColor: T.subText,
      tabBarLabelStyle: { display: 'none' }, // X hides labels
      tabBarIcon: ({ color, focused }) => {
        const [on, off] = ICONS[route.name] || ['ellipse', 'ellipse-outline'];
        return <Ionicons name={focused ? on : off} size={28} color={color} />;
      }
    })}>
      <Tab.Screen name="Home" component={SafeFeedScreen} />
      <Tab.Screen name="Search" component={SafeSearchScreen} />
      <Tab.Screen name="Watch" component={SafeWatchScreen} />
      <Tab.Screen name="Local" component={SafeLocalScreen} />
      <Tab.Screen name="Marketplace" component={SafeMarketplaceScreen} />
      <Tab.Screen name="Messages" component={SafeMessagesScreen} options={{ tabBarBadge: unreadMsgs > 0 ? unreadMsgs : undefined, tabBarBadgeStyle: { backgroundColor: T.accent, color: '#FFF' } }} />
      
      {/* Hidden Tabs (Accessible via navigation, but not shown on bottom bar) */}
      <Tab.Screen name="Notifications" component={SafeNotificationsScreen} options={{ tabBarButton: () => null }} />
      <Tab.Screen name="Profile" component={SafeProfileScreen} options={{ tabBarButton: () => null }} />
      <Tab.Screen name="Settings" component={SafeSettingsScreen} options={{ tabBarButton: () => null }} />
    </Tab.Navigator>
  );
}

function Root() {
  return (
    <RootStack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: T.bg } }}>
      <RootStack.Screen name="MainTabs" component={MainTabs} />
      <RootStack.Screen name="PostDetail" component={SafePostDetailScreen} />
      <RootStack.Screen name="UserProfile" component={SafeUserProfileScreen} />
      <RootStack.Screen name="Hashtag" component={SafeHashtagScreen} />
      <RootStack.Screen name="Saved" component={SafeSavedScreen} />
      <RootStack.Screen name="Admin" component={SafeAdminScreen} />
      <RootStack.Screen name="StartLive" component={SafeStartLiveScreen} options={{ presentation: 'modal' }} />
      <RootStack.Screen name="LiveRoom" component={SafeLiveRoomScreen} options={{ gestureEnabled: false }} />
    </RootStack.Navigator>
  );
}

export default function Navigator() {
  const { user, ready, recovering } = useAuth();
  if (!ready) {
    return (
      <View style={{ flex: 1, backgroundColor: T.bg, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={T.accent} size="large" />
      </View>
    );
  }
  // A recovery link signs the user in but they must set a password before
  // they land in the app.
  if (recovering) {
    return (
      <NavigationContainer theme={navTheme}>
        <AuthStack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: T.bg } }}>
          <AuthStack.Screen name="ResetPassword" component={SafeResetPasswordScreen} />
        </AuthStack.Navigator>
      </NavigationContainer>
    );
  }
  return (
    <NavigationContainer theme={navTheme}>
      {user ? <Root /> : <AuthFlow />}
    </NavigationContainer>
  );
}
