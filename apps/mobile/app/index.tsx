import { Redirect } from 'expo-router';

// The gate in _layout redirects unauthenticated users straight back out.
export default function Index() {
  return <Redirect href="/(tabs)" />;
}
