# Gemini（Veo）圖生影片升級指南 — 讓 4 幕貓頭鷹變成電影級真動畫

本資料夾保存了 4 張高解析原圖，專為匯入 **Google Gemini（Veo）／Google Flow**「圖片轉影片（Image-to-Video）」打造。
NightOwl 擴充功能已經預留好自動影片播放槽位：**有放影片就自動無縫循環播動畫，沒放就播高清微動態插畫**。

---

## 三步驟升級為真動畫螢幕保護

1. **上傳原圖到 Gemini（Veo）**：依序上傳下方 4 張原圖，並貼上對應的英文提示詞生成 5～8 秒無聲循環短片（建議選 `16:9`、`720p` 或 `1080p`）。
2. **下載並改名為對應檔名**，放進 `assets/screensaver/` 資料夾：
   - `scene-01-moonlit.mp4`
   - `scene-02-post.mp4`
   - `scene-03-window.mp4`
   - `scene-04-aurora.mp4`
3. **執行一鍵登錄腳本並重新載入擴充功能**：
   在專案根目錄執行：
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\sync-screensaver-videos.ps1
   ```
   然後到 `chrome://extensions/` 點擊 NightOwl 的「↻ 重新載入」，啟動螢幕保護就會自動播放真動畫！

---

## 四幕專屬 Gemini（Veo）圖生影片提示詞

### 第一幕：`scene-01-moonlit.jpg` → 存成 `scene-01-moonlit.mp4`
- **中文意境**：皎潔滿月下，古松枝頭的貓頭鷹緩慢轉頭環顧四方、眨眼呼吸，霧氣流動、螢火蟲微光飄浮。
- **建議直接複製貼上的英文提示詞**：
  > Subtle, serene, seamless looping animation of this exact painting. The horned owl perched on the pine branch slowly turns its head from left to right looking curiously around the night, blinks its glowing amber eyes naturally, and breathes gently as its chest feathers softly ripple in the night breeze. Pine needles sway slightly, valley mist drifts slowly beneath the full moon, and golden fireflies float lazily through the air. Static tripod camera, ultra-smooth cinematic painterly animation, no text, no sudden cuts.

### 第二幕：`scene-02-post.jpg` → 存成 `scene-02-post.mp4`
- **中文意境**：雪白貓頭鷹優雅振翅滑翔，爪中火漆封蠟信微微擺動並散落金色星塵，下方月夜鐘樓與薄霧緩慢掠過。
- **建議直接複製貼上的英文提示詞**：
  > Smooth, enchanting cinematic looping animation of this exact illustration. The snowy white owl gracefully beats its large feathered wings in slow, majestic flight across the moonlit sky, gliding forward as the parchment envelope with its crimson wax seal sways gently in its talons. Shimmering golden stardust trails behind the letter, night clouds drift past the full moon, and misty Gothic rooftops glide smoothly below. Gentle tracking camera, dreamy storybook cinema lighting, seamless motion, no text.

### 第三幕：`scene-03-window.jpg` → 存成 `scene-03-window.mp4`
- **中文意境**：雪夜書房窗臺上，貓頭鷹微微側頭眨眼看雪，窗外細雪飄落、燭火搖曳、熱茶嬝嬝冒煙。
- **建議直接複製貼上的英文提示詞**：
  > Cozy, peaceful, seamless looping animation of this exact scene. The fluffy owl perched on the wooden windowsill gently blinks its amber eyes, tilts its head slightly toward the snowy window, and breathes calmly. Outside the arched Gothic window, delicate snowflakes fall continuously past snow-dusted pine branches. Inside, the brass lantern candle flame flickers warmly casting soft dancing golden light on the owl's feathers, while gentle wisps of steam rise continuously from the ceramic teacup. Locked cinematic camera, ultra-cozy painterly animation, no text.

### 第四幕：`scene-04-aurora.jpg` → 存成 `scene-04-aurora.mp4`
- **中文意境**：翠綠極光如絲綢般在雪峰與靜湖倒影上流動，大貓頭鷹展翅悠然滑翔於星河夜空。
- **建議直接複製貼上的英文提示詞**：
  > Majestic, meditative seamless looping animation of this exact illustration. The grand midnight-indigo owl glides effortlessly through the night sky with slow, graceful wingbeats as emerald-green and soft violet Aurora Borealis ribbons shimmer and ripple smoothly across the starry sky. The still alpine lake below reflects the flowing aurora light with delicate water ripples. Slow serene gliding camera, breathtaking atmospheric painterly motion, no text.
