/**
 * Cấu hình và hằng số dùng chung cho toàn bộ ứng dụng Mặt Bằng Studio.
 */

export const STORAGE_KEY = 'mat-bang-studio-v1';
export const SETTINGS_STORAGE_KEY = 'mat-bang-studio-settings-v1';

export const UNIT_FACTORS = {
  m: 1,
  cm: 100,
  mm: 1000,
};

export const DEFAULT_SETTINGS = {
  toolBaseSize: 38,
  minimapOpacity: 50,
  minimapSize: 164,
  directionOpacity: 50,
  keypadOpacity: 50,
  showGrid: true,
  gridSpacing: 0.25,
  unit: 'mm',
  decimals: 0,
  showDims: true,
  showUnit: false,
  gridSnap: false,
  objectSnap: true,
  wallHatch: 'diagonal',
  wallThickness: 0.15,
  wallHeight: 2.7,
  topViewScale: 100,
  topViewVanishDist: 18,
  modelEdgePt: 1,
  showShadows: false,
  dimOffset: 0.06,
  dimEndpoint: 'slash',
  dimAlignToLine: true,
  dimTextPos: 'outside',
  dimColor: '#ff0000',
  // Màu dim thứ 2: dùng cho dim của tường bị chồng lên dim tường khác
  dimColor2: '#2563eb',
  dimFontSize: 12,
};

/** Nhãn hiển thị cho mọi chế độ thao tác và đối tượng vẽ. */
export const MODES = {
  select: 'Chọn',
  move: 'Di chuyển',
  rotate: 'Xoay',
  wall: 'Tường',
  door: 'Cửa đi',
  window: 'Cửa sổ',
  opening: 'Đục tường rỗng',
  stairs: 'Cầu thang',
  table: 'Bàn',
  chair: 'Ghế',
  tv_stand: 'Kệ ti vi',
  shoe_cabinet: 'Tủ giày',
  deco_wall: 'Vách trang trí tủ deco',
  upper_kitchen: 'Bếp trên',
  lower_kitchen: 'Bếp dưới',
  fridge: 'Khoang tủ lạnh',
  wine_cabinet: 'Tủ rượu',
  dining_table: 'Bàn ăn',
  bed: 'Giường',
  nightstand: 'Táp',
  wardrobe: 'Tủ áo',
  study_desk: 'Bàn học',
  vanity_table: 'Bàn phấn',
};

/** Danh mục cửa (dưới nút Cửa). */
export const DOOR_ITEMS = ['door', 'window', 'opening'];

/** Danh mục nội thất phân theo phòng (dưới nút Nội thất). */
export const FURNITURE_CATEGORIES = [
  {
    id: 'living',
    label: 'Phòng khách',
    items: ['table', 'chair', 'tv_stand', 'shoe_cabinet', 'deco_wall'],
  },
  {
    id: 'kitchen',
    label: 'Phòng bếp',
    items: ['upper_kitchen', 'lower_kitchen', 'fridge', 'wine_cabinet', 'dining_table'],
  },
  {
    id: 'bedroom',
    label: 'Phòng ngủ',
    items: ['bed', 'nightstand', 'wardrobe', 'study_desk', 'vanity_table'],
  },
];

/** Kích thước mặc định [dài, rộng] tính bằng mét cho các đối tượng cửa, cầu thang và nội thất. */
export const SYMBOLS = {
  door: [0.9, 0.9],
  window: [1.2, 0.16],
  opening: [1.0, 0.16],
  stairs: [1, 2.6],
  table: [1.4, 0.8],
  chair: [0.8, 0.8],
  tv_stand: [1.8, 0.45],
  shoe_cabinet: [1.0, 0.35],
  deco_wall: [1.6, 0.3],
  upper_kitchen: [2.0, 0.35],
  lower_kitchen: [2.0, 0.6],
  fridge: [0.75, 0.75],
  wine_cabinet: [0.9, 0.4],
  dining_table: [1.6, 0.9],
  bed: [1.6, 2.0],
  nightstand: [0.5, 0.45],
  wardrobe: [1.8, 0.6],
  study_desk: [1.2, 0.6],
  vanity_table: [1.0, 0.45],
};

/** Bản vẽ mẫu mặc định khi khởi tạo lần đầu. */
export const SAMPLE_PLAN = [
  ...[
    [0, 0, 8, 0],
    [8, 0, 8, 6],
    [8, 6, 0, 6],
    [0, 6, 0, 0],
    [4.5, 0, 4.5, 3.5],
    [4.5, 4.4, 4.5, 6],
    [4.5, 3.5, 8, 3.5],
  ].map(([x, y, a, b]) => ({ type: 'wall', x, y, a, b })),
  { type: 'door', x: 4.5, y: 4.4, angle: 270 },
  { type: 'window', x: 1.5, y: 0, angle: 0 },
  { type: 'window', x: 6, y: 0, angle: 0 },
  { type: 'bed', x: 5.8, y: 1, angle: 0 },
  { type: 'table', x: 1.4, y: 2.2, angle: 0 },
  { type: 'stairs', x: 0.6, y: 3, angle: 0 },
];

export const KEYPAD_KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', '×'];

export const DIRECTION_KEYS = {
  ArrowUp: [0, -1],
  ArrowLeft: [-1, 0],
  ArrowDown: [0, 1],
  ArrowRight: [1, 0],
};

export const VIEWPORT_CONFIG = {
  defaultScale: 65,
  minScale: 0.5,
  maxScale: 640,
  fitMaxScale: 120,
  subGridMinScale: 48,
  snapStep: 0.25,
};

export const COLORS = {
  background: '#fbfcfb',
  gridMajor: '#d5e1dc',
  gridMinor: '#edf2ef',
  strokeDefault: '#43645b',
  strokeActive: '#078468',
  textDefault: '#25423b',
  textActive: '#0d876d',
  fillDefault: '#e1eee8',
  fillActive: '#a8e3cd',
  preview: '#0d876d',
};

export const WALL_THICKNESS = DEFAULT_SETTINGS.wallThickness;
