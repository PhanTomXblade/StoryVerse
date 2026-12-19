import * as ImagePicker from 'expo-image-picker';
import { api } from './api';
import type { GeneratedImage } from './types';

export async function pickPicture(camera = false) {
  if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
    throw new Error('Allow camera access in Android settings to take a picture.');
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], base64: true, quality: .55 };
  const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled) return undefined;
  const base64 = result.assets[0].base64;
  if (!base64 || base64.length > 5_500_000) throw new Error('Choose a smaller photo.');
  return (await api<GeneratedImage>('/images/upload', 'POST', { base64 })).url;
}

