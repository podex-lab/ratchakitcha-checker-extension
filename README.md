# Ratchakitcha Checker

เครื่องมือเช็คเลขทะเบียนนิติบุคคล (13 หลัก) จากไฟล์ CSV บน https://ratchakitcha.soc.go.th/ (แท็บ **พิทักษ์ทรัพย์/ล้มละลาย คนไร้ความสามารถ ฯลฯ**)

## แนะนำ: ใช้งานผ่าน Chrome Extension (`extension/`) — ไม่ติดลูป Verify Human
**ทำไม Playwright ถึงติดลูป Verify Human?**
เมื่อ Playwright เปิด Chrome เอง ระบบเบราว์เซอร์จะติดธง automated browser ทำให้ Cloudflare Turnstile บน `ratchakitcha.soc.go.th` วนถาม "Verify you are human" ซ้ำแม้คนจะกดเอง

การใช้ **Chrome Extension บน Google Chrome ปกติของคุณ** ช่วยแก้ปัญหานี้ได้ตรงจุดโดยไม่ต้องบายพาสใด ๆ เพราะเป็นเบราว์เซอร์จริงของคุณเอง เมื่อผ่าน Cloudflare ตามปกติครั้งเดียวแล้ว Extension จะช่วยเช็คเลขทีละรายการบนแท็บเดิมให้ทันที

### วิธีติดตั้งและใช้งาน Chrome Extension (ใช้เวลา 10 วินาที)
1. เปิด Google Chrome ปกติแล้วไปที่ `chrome://extensions/`
2. เปิดสวิตช์ **Developer mode (โหมดนักพัฒนาซอฟต์แวร์)** ที่มุมขวาบน
3. กด **Load unpacked (โหลดส่วนขยายที่แตกไฟล์แล้ว)** แล้วเลือกโฟลเดอร์:
   ```text
   d:\Hobbies\G-Forge\software\ratchakitcha-checker-extension\extension
   ```
4. เปิดเว็บ https://ratchakitcha.soc.go.th/ ในแท็บปกติ (กดผ่าน Cloudflare ครั้งเดียวตามปกติ)
5. คลิกไอคอน **Ratchakitcha Checker** ด้านขวาบนเพื่อเปิด Side Panel:
   - เลือกไฟล์ `.csv` ที่มีแค่เลขนิติบุคคลเรียงต่อกัน (ไม่ต้องมีหัวตารางก็ได้ เช่น [sample/sample-juristic-ids.csv](sample/sample-juristic-ids.csv)) หรือวางเลขตรง ๆ ลงกล่องข้อความ
   - กด **เริ่มเช็ค** (หากระหว่างทาง Cloudflare ถามซ้ำ Extension จะหยุดให้อัตโนมัติ กดผ่านในหน้าเว็บแล้วกด **ทำต่อ**)
   - กด **ดาวน์โหลดผลลัพธ์ (.csv)** เมื่อเสร็จ

### รูปแบบไฟล์ CSV
**ไฟล์นำเข้า (ตัวอย่างง่าย ๆ มีแค่เลขเรียงลงมาได้เลย):**
```csv
0105546083874
9999999999999
```

**ไฟล์ผลลัพธ์ (4 คอลัมน์เรียบง่าย):**
```csv
เลขนิติบุคคล,ผลตรวจ,ชื่อประกาศ,ลิงก์
0105546083874,พบ,ประกาศเจ้าพนักงานพิทักษ์ทรัพย์ เรื่อง คำสั่งพิทักษ์ทรัพย์เด็ดขาด ...,https://ratchakitcha.soc.go.th/documents/103013.pdf
9999999999999,ไม่พบ,,
```

---

## รัน Unit Tests
```powershell
npm test
```

## โหมด CLI (Playwright เดิมใน `src/`)
เก็บไว้ในโฟลเดอร์ `src/` สำหรับอ้างอิงหรือใช้งานแบบ CLI (หมายเหตุ: โหมด Playwright มีข้อจำกัดที่ Cloudflare Turnstile อาจวนถาม verify human บนหน้าเว็บนี้ จึงแนะนำให้ใช้ `extension/` บน Chrome ปกติเป็นหลัก)
