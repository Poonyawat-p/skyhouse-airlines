# Skyhouse Airlines — Real Foley SFX Directory

วางไฟล์เสียงจริง (`.mp3`, 160–192 kbps, 44.1 kHz, Normalized `-14 LUFS`, ตัดความเงียบหัวไฟล์ออกแล้ว) ลงในโฟลเดอร์นี้ตามชื่อไฟล์ด้านล่าง

ไฟล์ในโฟลเดอร์นี้จะถูกเสิร์ฟผ่าน **Cloudflare Workers Static Assets** (`/sfx/*.mp3`) โดยอัตโนมัติ (ไม่ต้องใช้ R2 สำหรับไฟล์ขนาดเล็กรวม < 25 MB)

## รายชื่อไฟล์เสียงและคำแนะนำ

| Cue Key | ชื่อไฟล์ที่ต้องวาง | ความยาวแนะนำ | ใช้ในจังหวะ |
| :--- | :--- | :--- | :--- |
| `countdown` | `countdown-tick.mp3` | 0.2–0.4s | นับถอยหลัง 3, 2, 1 |
| `launch` | `cabin-chime-takeoff.mp3` | 1.5–2.0s | เริ่มเกม (Ding-dong + เครื่องยนต์เจ็ตเร่ง) |
| `board` | `boarding-scan.mp3` | 0.15–0.3s | ผู้เล่นกดรับผู้โดยสาร |
| `fly` | `plane-flyby.mp3` | 0.5–1.0s | ผู้เล่นกดออกบิน |
| `arrive` | `arrival-bell.mp3` | 0.5–1.0s | ส่งผู้โดยสารถึงจุดหมาย |
| `warp` | `skywarp.mp3` | 0.8–1.2s | สกิล Skywarp Express |
| `hijack` | `skyjack-boom.mp3` | 0.8–1.2s | สกิล Skyjack Bomb / Attack Jet |
| `trap_arm` | `trap-arm.mp3` | 0.2–0.4s | วางกับดัก Phantom Snare |
| `trap_hit` | `trap-hit.mp3` | 0.6–1.0s | เหยียบกับดัก Phantom Snare |
| `santa_start` | `santa-bells.mp3` | 1.0–1.5s | เริ่มอีเวนต์ Santa Clash |
| `santa_tap` | `santa-tap.mp3` | 0.08–0.15s | กดรัวสู้ Santa Clash |
| `santa_win` | `santa-win.mp3` | 0.8–1.5s | ป้องกัน Santa Clash สำเร็จ |
| `santa_lose` | `santa-lose.mp3` | 0.8–1.5s | แพ้ Santa Clash (เสียผู้โดยสาร) |
| `auction_start` | `auction-gavel.mp3` | 0.5–1.0s | เปิด/ปิดประมูลสกิล |
| `bid` | `auction-bid.mp3` | 0.15–0.3s | มีผู้เล่นบิดราคาเพิ่ม |
| `final_tick` | `stopwatch-tick.mp3` | 0.1–0.2s | นับถอยหลัง 10 วินาทีสุดท้าย |
| `game_end` | `victory-fanfare.mp3` | 2.5–4.0s | จบเกม / ขึ้นโพเดียม |
