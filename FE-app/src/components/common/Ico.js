import React from 'react';
import { MaterialCommunityIcons } from '@expo/vector-icons';

// Icon dùng chung thay cho emoji. Đặt được giữa dòng chữ; không truyền color thì lấy màu của chữ bao ngoài.
const Ico = ({ name, size = 15, color, style }) => (
  <MaterialCommunityIcons name={name} size={size} color={color} style={style} />
);

export default Ico;
