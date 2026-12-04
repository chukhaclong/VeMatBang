# Báo Cáo Cấu Trúc Module — Mặt Bằng Studio

Tài liệu này mô tả cấu trúc mã nguồn sau khi tách ứng dụng **Mặt Bằng Studio** trong thư mục `dist/` sang kiến trúc **ES Module** thuần trình duyệt (không cần công cụ build).

---

## 1. Tổng quan kiến trúc

Ứng dụng được tổ chức theo **3 lớp phân tách trách nhiệm** và **1 điểm khởi chạy (`main.js`)**, đảm bảo phụ thuộc đi theo một chiều (không có vòng lặp phụ thuộc):

```mermaid
flowchart TD
    HTML["dist/index.html"] --> MAIN["js/main.js"]

    MAIN --> CANVAS["Lớp canvas/"]
    MAIN --> FEATURES["Lớp features/"]
    MAIN --> CORE["Lớp core/"]

    subgraph FEATURES["features/ (Các tính năng độc lập)"]
        TB["toolbar.js"]
        WB["wallBuilder.js"]
        EXP["exportPng.js"]
        DXF["exportDxf.js"]
        PA["planActions.js"]
        SET["settings.js"]
        SC["shortcuts.js"]
    end

    subgraph CANVAS["canvas/ (Hiển thị & Tương tác 2D)"]
        REN["renderer.js"]
        VP["viewport.js"]
        INT["interaction.js"]
    end

    subgraph CORE["core/ (Nền tảng dữ liệu & Hình học)"]
        CFG["config.js"]
        DOM["dom.js"]
        STO["storage.js"]
        UNI["units.js"]
        GEO["geometry.js"]
        STA["state.js"]
        HIS["history.js"]
    end

    FEATURES --> CANVAS
    FEATURES --> CORE
    CANVAS --> CORE
    STA --> STO
    STA --> CFG
    STA --> DOM
    HIS --> STA
    GEO --> CFG
    STO --> CFG
```

### Nguyên tắc thiết kế

- **Mỗi chức năng một file riêng biệt**: Các nghiệp vụ người dùng (`toolbar`, `wallBuilder`, `commands`, `exportPng`, `planActions`, `shortcuts`) nằm độc lập trong `dist/js/features/`.
- **Tách biệt trạng thái và giao diện**: `core/state.js` giữ trạng thái tập trung và dùng cơ chế `onSync(listener)` để tự động cập nhật giao diện (`renderer.js`, `toolbar.js`) khi dữ liệu thay đổi.
- **Thuần ES Module**: Chạy trực tiếp trên trình duyệt thông qua `<script type="module" src="js/main.js"></script>`, phù hợp với cấu hình static hosting trong `.openai/hosting.json` (`"directory": "dist"`).

---

## 2. Cây thư mục

```text
dist/
├── index.html                  # Khung HTML giao diện, nạp style.css và js/main.js
├── style.css                   # CSS đã định dạng và phân nhóm theo thành phần UI
└── js/
    ├── main.js                 # Điểm khởi chạy (bootstrap), khởi tạo các module
    ├── core/
    │   ├── config.js           # Hằng số, chế độ vẽ, kích thước ký hiệu, cài đặt mặc định
    │   ├── dom.js              # Tiện ích truy cập và tạo phần tử DOM
    │   ├── storage.js          # Đọc/ghi bản vẽ và cài đặt với localStorage
    │   ├── units.js            # Quy đổi đơn vị (m, cm, mm) & định dạng số thập phân
    │   ├── geometry.js         # Bắt điểm lưới/đối tượng, khung bao, dò chọn
    │   ├── state.js            # Trạng thái trung tâm & cơ chế đồng bộ UI (sync)
    │   └── history.js          # Lịch sử Hoàn tác (Undo) / Làm lại (Redo)
    ├── canvas/
    │   ├── renderer.js         # Vẽ lưới tọa độ, tường, kích thước, nội thất & xem trước
    │   ├── viewport.js         # Thu phóng, vừa khung, chuyển đổi tọa độ & ResizeObserver
    │   └── interaction.js      # Xử lý sự kiện chuột/chạm/lăn chuột trên Canvas
    └── features/
        ├── toolbar.js          # Thanh công cụ, đổi chế độ, xoay 90°, xóa đối tượng
        ├── wallBuilder.js      # Bảng điều hướng (trái) & bàn phím số (phải) tự ẩn/hiện trong khung 2D
        ├── exportPng.js        # Xuất bản vẽ ra tệp ảnh mat-bang.png
        ├── exportDxf.js        # Lưu bản vẽ ra tệp AutoCAD DXF (mat-bang.dxf)
        ├── planActions.js      # Bản vẽ mới (có hỏi lưu bản vẽ cũ DXF)
        ├── settings.js         # Hộp thoại cài đặt từ nút trên thanh đầu (đơn vị, thập phân, bắt điểm)
        └── shortcuts.js        # Phím tắt bàn phím (Esc, Delete, mũi tên, Ctrl/Cmd+Z/Y)
```

---

## 3. Chi tiết từng file và module

### 3.1. Giao diện & Khởi chạy

| File | Vai trò chính | Thành phần / Hàm xuất khẩu |
| :--- | :--- | :--- |
| `dist/index.html` | Định nghĩa cấu trúc HTML của trình vẽ (header, toolbar, canvas, thanh trạng thái, form lệnh, bảng bên). | Nạp `style.css` và `js/main.js` dạng `type="module"`. |
| `dist/style.css` | Định kiểu giao diện, phân tách thành 6 nhóm: biến cơ bản, header, bố cục chính, nút bấm/input, vùng vẽ, bảng điều khiển & responsive. | CSS thuần. |
| `dist/js/main.js` | Điểm vào duy nhất của ứng dụng; gọi khởi tạo tất cả module theo thứ tự và đồng bộ trạng thái ban đầu. | `bootstrap()` (nội bộ, gọi `setMode('select')` và `sync()`). |

### 3.2. Lớp nền tảng (`dist/js/core/`)

| File | Vai trò chính | API xuất khẩu (`export`) | Phụ thuộc |
| :--- | :--- | :--- | :--- |
| `config.js` | Tập trung toàn bộ cấu hình tĩnh và dữ liệu mặc định. | `STORAGE_KEY`, `MODES`, `SYMBOLS`, `SAMPLE_PLAN`, `COMMAND_SYMBOLS`, `COMMAND_EXAMPLES`, `KEYPAD_KEYS`, `DIRECTION_KEYS`, `VIEWPORT_CONFIG`, `COLORS`, `WALL_THICKNESS` | Không |
| `dom.js` | Tránh lặp lại thao tác truy vấn và tạo nút bấm DOM. | `$(id)`, `createButton(parent, label, onClick, id)` | Không |
| `storage.js` | Lưu trữ bền vững dữ liệu bản vẽ trong trình duyệt (`localStorage`). | `loadPlan()`, `savePlan(items)` | `config.js` |
| `geometry.js` | Tính toán hình học 2D: kích thước đối tượng, phân tích kích thước nhập, bắt điểm lưới, chiếu tia hướng, bounding box và dò chọn. | `getItemSize(item)`, `parseDrawingSize(mode, raw)`, `getPreviewSize(mode, raw)`, `snapPoint(point, enabled)`, `getDirectionVector(start, target)`, `directionToAngle(dir)`, `projectPointOnRay(start, point, dir)`, `getPlanBounds(items)`, `findSelectedIndex(items, px, py, scale)` | `config.js` |
| `state.js` | Lưu trữ trạng thái động (`items`, `mode`, `selected`, `start`, `hover`, `drag`, `lockedDir`, `hasTypedSize`, `viewport`) và điều phối thông báo đồng bộ. | `state`, `setNotice(message)`, `setCoords(point)`, `onSync(listener)`, `sync()` | `config.js`, `dom.js`, `storage.js` |
| `history.js` | Quản lý hai ngăn xếp lịch sử thay đổi cho Undo/Redo. | `canUndo()`, `canRedo()`, `commitChange(nextItems, options)`, `undo()`, `redo()` | `state.js` |

### 3.3. Lớp Canvas (`dist/js/canvas/`)

| File | Vai trò chính | API xuất khẩu (`export`) | Phụ thuộc |
| :--- | :--- | :--- | :--- |
| `renderer.js` | Vẽ lưới tọa độ 1 m / 0,25 m, vẽ tường kèm số đo, vẽ các ký hiệu (`door`, `window`, `bed`, `table`, `stairs`) và hình xem trước. | `renderItem(ctx, item, scale, active)`, `draw()`, `initRenderer()` | `config.js`, `dom.js`, `state.js` |
| `viewport.js` | Quản lý camera 2D (tỉ lệ phóng, gốc tọa độ, kích thước vùng nhìn), chuyển đổi tọa độ màn hình ↔ mét, `ResizeObserver` HiDPI và các nút `+`, `−`, `Vừa khung`. | `screenToWorld(clientX, clientY, snap)`, `fitToView()`, `zoomBy(factor, cx, cy)`, `initViewport()` | `config.js`, `dom.js`, `geometry.js`, `state.js`, `renderer.js` |
| `interaction.js` | Xử lý tương tác trực tiếp trên `<canvas>`: kéo khung nhìn (chuột giữa hoặc chế độ `pan`), vẽ nối tường, đặt ký hiệu, chọn đối tượng, hiển thị tọa độ con trỏ và zoom bằng con lăn. | `initCanvasInteraction()` | `config.js`, `dom.js`, `geometry.js`, `history.js`, `state.js`, `wallBuilder.js`, `renderer.js`, `viewport.js` |

### 3.4. Lớp tính năng (`dist/js/features/`)

| File | Vai trò chính | API xuất khẩu (`export`) | Phần tử DOM liên quan |
| :--- | :--- | :--- | :--- |
| `toolbar.js` | Tạo nút chuyển chế độ (`Chọn`, `Tường`, `Cửa đi`, `Cửa sổ`, `Giường`, `Bàn`, `Cầu thang`, `Di chuyển`), nút `Hoàn tác`, `Làm lại`, `Xoay 90°`, `Xóa` và đồng bộ trạng thái `disabled`/`active`. | `setMode(nextMode)`, `rotateSelected()`, `removeSelected()`, `initToolbar()` | `#tools`, `#mode-*`, `#undo`, `#redo`, `#rotate`, `#delete`, `#plan` |
| `wallBuilder.js` | Khóa trục & hướng (bảng trái), nhập kích thước (bảng phải) tự động hiện khi chọn lệnh vẽ và ẩn khi không vẽ. | `addWall(from, to)`, `syncDirectionButtons()`, `syncSizeInputForMode(mode)`, `toggleDirection(dir)`, `confirmDrawing()`, `applySizeKey(key)`, `initWallBuilder()` | `#draw-directions-panel`, `#draw-keypad-panel`, `#keys`, `#size-label`, `#distance`, `#directions`, `#confirm-draw` |
| `exportPng.js` | Tạo Canvas ngoại tuyến độ phân giải cao từ khung bao toàn bản vẽ và tải xuống tệp `mat-bang.png`. | `exportPlanAsPng()`, `initExportPng()` | `#export` |
| `exportDxf.js` | Chuyển đổi tường và ký hiệu sang thực thể AutoCAD DXF (`LINE`, `ARC`, `TEXT`) theo đơn vị đang chọn và tải `mat-bang.dxf`. | `buildDxfContent(items, settings)`, `exportPlanAsDxf()`, `initExportDxf()` | `#export-dxf` |
| `planActions.js` | Tạo bản vẽ mới; hiển thị hộp thoại hỏi lưu bản vẽ cũ (DXF) trước khi xóa trắng. | `initPlanActions()` | `#new`, `#new-plan-modal`, `#modal-save-new`, `#modal-discard`, `#modal-cancel` |
| `settings.js` | Mở hộp thoại cài đặt từ nút trên thanh đầu (`unit`, `decimals`, `showDims`, `showUnit`, `gridSnap`, `objectSnap`) và lưu `localStorage`. | `initSettings()` | `#open-settings`, `#settings-modal`, `#settings-close`, `#dims`, `#show-unit`, `#snap`, `#object-snap`, `#unit`, `#decimals` |
| `shortcuts.js` | Lắng nghe phím tắt toàn cục: `Escape`, `Delete`, `Ctrl/Cmd + Z`, `Ctrl/Cmd + Y`, `Ctrl/Cmd + Shift + Z`. | `initShortcuts()` | `document` |

---

## 4. Luồng hoạt động chính

1. **Khởi động (`main.js`)**: Đăng ký listener vẽ lại (`initRenderer`), theo dõi kích thước Canvas (`initViewport`), dựng thanh công cụ (`initToolbar`), gắn sự kiện Canvas (`initCanvasInteraction`), khởi tạo các tính năng bảng bên & phím tắt, rồi đặt chế độ mặc định `select` và gọi `sync()`.
2. **Thay đổi dữ liệu bản vẽ**: Mọi thao tác thêm/sửa/xóa đều đi qua `commitChange()` trong `core/history.js` (hoặc `undo()`/`redo()`). Hàm này cập nhật `state.items`, ghi nhận lịch sử và gọi `sync()`.
3. **Đồng bộ tự động (`sync()`)**: Lưu `state.items` xuống `localStorage` qua `storage.js`, sau đó kích hoạt các hàm đã đăng ký qua `onSync()`:
   - `renderer.js -> draw()` vẽ lại Canvas.
   - `toolbar.js -> syncToolbarButtons()` cập nhật trạng thái bật/tắt của các nút `Hoàn tác`, `Làm lại`, `Xoay 90°`, `Xóa`.

---

## 5. Lưu ý khi chạy và mở rộng

- **Cách chạy**: Do sử dụng `<script type="module">`, cần phục vụ thư mục `dist/` qua máy chủ HTTP tĩnh (ví dụ static hosting theo `.openai/hosting.json` hoặc máy chủ cục bộ), không mở trực tiếp bằng giao thức `file://` để tránh chính sách CORS của trình duyệt.
- **Mở rộng tính năng mới**:
  - Thêm loại đồ nội thất mới: khai báo kích thước/nhãn trong `core/config.js` và hàm vẽ chi tiết trong `canvas/renderer.js`.
  - Thêm lệnh văn bản mới: bổ sung từ khóa xử lý trong `features/commands.js` và ví dụ vào `COMMAND_EXAMPLES` trong `core/config.js`.
  - Thêm công cụ độc lập mới: tạo một file mới trong `dist/js/features/` với hàm `init*()` và gọi trong `dist/js/main.js`.
