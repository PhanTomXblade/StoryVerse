import { Tabs } from 'expo-router';
import { colors, icon, type IconName } from '../../components/ui';

const tabs: { name: string; title: string; glyph: IconName; active: IconName }[] = [
  { name: 'index', title: 'Explore', glyph: 'compass-outline', active: 'compass' },
  { name: 'library', title: 'Library', glyph: 'library-outline', active: 'library' },
  { name: 'create', title: 'Create', glyph: 'add-circle-outline', active: 'add-circle' },
  { name: 'chats', title: 'Chats', glyph: 'chatbubbles-outline', active: 'chatbubbles' },
  { name: 'profile', title: 'Profile', glyph: 'person-circle-outline', active: 'person-circle' },
];
export default function TabLayout() {
  return <Tabs screenOptions={{
    headerShown: false, sceneStyle: { backgroundColor: colors.bg }, tabBarHideOnKeyboard: true,
    tabBarActiveTintColor: colors.violet, tabBarInactiveTintColor: colors.quiet,
    tabBarStyle: { backgroundColor: '#15151E', borderTopColor: colors.line },
    tabBarLabelStyle: { fontSize: 11, fontWeight: '700' },
  }}>
    {tabs.map(tab => <Tabs.Screen key={tab.name} name={tab.name} options={{
      title: tab.title, tabBarIcon: ({ focused, color, size }) => icon(focused ? tab.active : tab.glyph, color, size),
    }} />)}
  </Tabs>;
}

