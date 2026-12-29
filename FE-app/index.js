import { registerRootComponent } from 'expo';

import App from './App';
import { registerBeaconBackground } from './src/services/beaconBackground';

// Đăng ký ở đây vì Android có thể dựng lại app chỉ để chạy phao, không mở giao diện.
registerBeaconBackground();

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
