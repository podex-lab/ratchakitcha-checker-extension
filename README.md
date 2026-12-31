# Ratchakitcha Bankruptcy Checker (Headed Playwright CLI)

เครื่องมือ CLI แบบ **Headed Playwright (Human-in-the-Loop)** สำหรับอ่านเลขทะเบียนนิติบุคคล (13 หลัก) จากไฟล์ `.csv`, `.xlsx`, `.xls` แล้วค้นหาประกาศหมวด **พิทักษ์ทรัพย์/ล้มละลาย คนไร้ความสามารถ ฯลฯ** บน https://ratchakitcha.soc.go.th/ และส่งออกผลลัพธ์เป็นไฟล์ Excel / CSV

## หลักการทำงานเรื่อง Cloudflare (โปร่งใสและไม่บายพาส)
- เปิดหน้าต่าง **Google Chrome / Microsoft Edge จริง** (`headless: false`) พร้อม persistent profile (`.browser-profile/`)
- **ไม่มีการบายพาสหรือแก้ Cloudflare อัตโนมัติ** — หากพบหน้าตรวจสอบความปลอดภัยของ Cloudflare (ทั้งตอนเปิดครั้งแรกหรือระหว่างทาง) สคริปต์จะ **หยุดอัตโนมัติ (Auto-Pause)** และแจ้งให้คุณกดยืนยันเองในหน้าต่างเบราว์เซอร์ แล้วกด `Enter` ใน Terminal เพื่อทำต่อทันที
- ค้นหาทีละรายการแบบเรียงลำดับพร้อมหน่วงเวลาสุภาพ (`--delay` + `--jitter`) และลบเลขซ้ำก่อนค้นหา
- บันทึก **Checkpoint** หลังตรวจเสร็จทุกเลข หากกด `Ctrl+C` หรือต้องพักกลางคัน สามารถรันคำสั่งเดิมเพื่อทำต่อจากจุดที่ค้างได้ทันที

## การติดตั้ง

ต้องมี Node.js 18+ และ Google Chrome (หรือ Microsoft Edge) ติดตั้งอยู่บนเครื่อง

```powershell
npm install
```

## การใช้งาน

### 1. ทดสอบรันกับไฟล์ตัวอย่าง
```powershell
npm start -- --input sample/sample-juristic-ids.csv
```

### 2. รันกับไฟล์ Excel / CSV จริง
```powershell
npm start -- --input "C:\path\to\companies.xlsx" --column "เลขทะเบียนนิติบุคคล" --output "output/result.xlsx" --delay 4000
```

### ตัวเลือกคำสั่งทั้งหมด

| Option | คำอธิบาย | ค่าเริ่มต้น |
| --- | --- | --- |
| `-i, --input <path>` | ไฟล์ต้นฉบับ `.csv`, `.xlsx`, `.xls` (จำเป็น) | - |
| `-o, --output <path>` | ไฟล์ผลลัพธ์ `.xlsx` หรือ `.csv` | `<input>_checked.xlsx` |
| `-c, --column <name>` | ชื่อคอลัมน์เลขนิติบุคคล | ตรวจจับอัตโนมัติ |
| `-s, --sheet <name>` | ชื่อชีตใน Excel | ชีตแรก |
| `--delay <ms>` | หน่วงเวลาขั้นต่ำต่อรายการ (ms) | `3500` |
| `--jitter <ms>` | สุ่มบวกเวลาเพิ่ม 0..jitter (ms) | `1500` |
| `--checkpoint <path>` | ไฟล์เก็บสถานะ Pause/Resume | `<output>.checkpoint.json` |
| `--profile <path>` | โฟลเดอร์เก็บ Profile เบราว์เซอร์ | `./.browser-profile` |
| `--channel <chrome\|msedge>` | เลือกเบราว์เซอร์ | `chrome` (fallback `msedge`) |
| `--limit <n>` | จำกัดจำนวนเลขที่จะตรวจในรอบนี้ | ไม่จำกัด |
| `--recheck-errors` | ตรวจซ้ำเฉพาะเลขที่เคย `ERROR` | ปิด |

## คอลัมน์ผลลัพธ์ที่เพิ่มให้ในไฟล์ส่งออก
- `rkj_juristic_id_normalized`: เลขนิติบุคคล 13 หลักที่ทำความสะอาดแล้ว (เติมเลข `0` นำหน้าให้อัตโนมัติกรณี Excel ตัดเลข 0 นำหน้าจนเหลือ 12 หลัก)
- `rkj_status`: `FOUND`, `NOT_FOUND`, `INVALID_ID`, `ERROR`, `PENDING`
- `rkj_bankruptcy_flag`:
  - `YES` = พบประกาศพิทักษ์ทรัพย์/ล้มละลาย/ฟื้นฟูกิจการ/ประนอมหนี้
  - `CLEARED` = พบเฉพาะประกาศปลดจากล้มละลาย/ยกเลิกการล้มละลาย/ถอนคำสั่งพิทักษ์ทรัพย์
  - `OTHER_NOTICE` = พบประกาศอื่นในหมวด ง
  - `NO` = ไม่พบประกาศ
- `rkj_category_summary`: สรุปประเภทประกาศที่พบ
- `rkj_total_matches`: จำนวนประกาศที่พบทั้งหมด
- `rkj_latest_title`: ชื่อเรื่องประกาศล่าสุด
- `rkj_latest_date`: วันที่ประกาศล่าสุด
- `rkj_latest_ref`: เล่ม / ตอน / หน้า
- `rkj_latest_pdf_url`: ลิงก์ PDF เอกสารล่าสุด
- `rkj_all_pdf_urls`: ลิงก์ PDF ทั้งหมดในหน้าแรก (คั่นด้วย ` | `)
- `rkj_checked_at`: เวลาที่ตรวจสอบ (ISO 8601)
- `rkj_error`: รายละเอียดข้อผิดพลาด (ถ้ามี)

## การรัน Unit Tests
```powershell
npm test
```
