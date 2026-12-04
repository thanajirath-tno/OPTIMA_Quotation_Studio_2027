# ติดตั้ง OPTIMA บน Google Cloud Run (Staging ก่อน)

1. ให้ IT สร้าง Project ภายใต้ Organization ของ OPTIMA แยก Staging กับ Production เปิด Cloud Run, Artifact Registry, Cloud Build, Identity-Aware Proxy และ Cloud Storage ตามขั้นตอนของบริษัท
2. สร้าง Bucket แบบ private เปิด uniform bucket-level access และ public access prevention ให้ Service Account ของ Cloud Run อ่าน/เขียน object ได้เฉพาะ Bucket นี้ อย่าใช้ access key แบบฝังไฟล์ เปิด versioning เพื่อเก็บ revision ของ manifest และให้ IT กำหนดอายุ object versions โดยคำนึงถึงการกู้คืน อย่าตั้ง lifecycle ลบ prefix ที่แอปใช้งานโดยไม่ตรวจการอ้างถึงจาก manifest
3. สร้าง Cloud Run service จาก Dockerfile ที่ราก repo โดยใช้ runtime service account ดังกล่าว ตั้ง Required authentication และ **เปิด IAP โดยตรงบน Cloud Run** ให้ Google Group ของผู้ทดสอบมี IAP-secured Web App User และตั้ง Cloud Run Invoker ให้ IAP service agent ตามคู่มือ Google ห้ามให้ allUsers เข้า Stage/Production
4. ใส่ค่าตัวแปรจากตารางด้านล่าง ใช้ audience ของ service นี้เท่านั้น
5. ล็อกอินด้วยบัญชี Google ของ Admin ที่กำหนด เปิดเว็บ Staging แล้วกด Initialize empty storage เพียงครั้งเดียวเพื่อสร้าง manifest เปล่า เมื่อตรวจว่าเข้าหน้าทำงานได้ ให้เอา `OPTIMA_ENABLE_BOOTSTRAP` ออก หลังจากนั้นเพิ่มสิทธิ์ผู้ใช้ตามเมนูเดิม
6. ซ้อม Backup → Restore ใน Stage; การเปลี่ยน email ของ bootstrap ใช้เครื่องมือแปลงสำเนาด้านล่างเฉพาะเมื่อจำเป็น ตรวจยอด เงิน ภาษี PDF และสิทธิ์เทียบ Site ก่อนแผนสลับจริง

| ตัวแปร Runtime | ค่า |
|---|---|
| `OPTIMA_GCS_BUCKET` | ชื่อ Bucket ไม่รวม `gs://` |
| `OPTIMA_IAP_AUDIENCE` | `/projects/PROJECT_NUMBER/locations/REGION/services/SERVICE_NAME` |
| `OPTIMA_BOOTSTRAP_EMAIL` | email ของ Google Workspace ที่ IT อนุมัติให้เป็น Admin ตั้งต้น |
| `OPTIMA_PUBLIC_ORIGIN` | URL ของ service แบบ `https://…` ไม่มี trailing slash ใช้ตอนสร้าง storage |
| `OPTIMA_ENABLE_BOOTSTRAP` | `1` เฉพาะช่วงสร้างพื้นที่เปล่า แล้วถอดออก |
| `PORT` | Cloud Run กำหนดให้เอง; image ใช้ 8080 เป็นค่าเริ่มต้น |

สามารถสร้าง image ด้วย Cloud Build จาก repo นี้ หรือทดสอบ Dockerfile บนเครื่องของ IT ก่อนนำไป Deploy อย่าใช้โหมด `OPTIMA_RUNTIME=local` ใน container บน Cloud; entrypoint จะไม่เริ่มงานเมื่อพบค่านี้ แอปใช้ GCS ผ่าน service identity ของ Cloud Run ไม่ต้องใช้คีย์ service account แบบ JSON

## เมื่ออีเมล Admin ตั้งต้นเปลี่ยน

Raw Backup v3 ตรวจอีเมล Admin ตั้งต้น ซึ่งผูกกับแถวของค่าบริษัทและ Directory ให้ใช้:
```sh
python3 port/remap_backup_owner.py --from-email OLD_EMAIL --to-email NEW_EMAIL --output staging-copy source/*.zip
```
ทำบนเครื่องที่เข้าถึงข้อมูลได้รับอนุญาต ใช้สำเนาเท่านั้น เก็บต้นฉบับแยก เครื่องมือไม่ส่งไฟล์ออกจากเครื่อง ไม่เปลี่ยนเลขเอกสาร ยอด หรือ actor ใน Audit และปฏิเสธเมื่ออีเมลปลายทางมีแถวอยู่แล้ว หากจะโอนไปให้คนละคน ให้ IT พิจารณาค่าประจำตัวของบัญชีเก่าก่อน Restore; เครื่องมือนี้ย้ายทั้งแถวตั้งค่าต้นทาง ไม่ทำ identity merge อัตโนมัติ

## หลักฐานก่อน Go Live

- ให้บัญชีอนุญาตและบัญชีที่ไม่มีสิทธิ์ทดลองทั้ง UI/API; ตรวจการใช้บัญชี Google เดิมและการ sign out
- เทียบ Quotation, Invoice, Receipt, Pricing, Settings, Directory, Activity, 50 ทวิ, ลายเซ็นและ PDF ขนาดยาวภายใต้ TH/EN จากต้นฉบับจริง ตรวจว่าการยกเลิก Quotation ที่มี Invoice ออกแล้วและการกดบันทึกซ้ำได้ผลเดิม
- นำ Backup จริงเข้าระบบ Staging แยกแล้วส่งออกเทียบใหม่ ตรวจรายการสำคัญทั้งระดับสรุปและรายฉบับ ปิดการเขียนฝั่งเดิมก่อนตัดจริงและกำหนดแผนย้อนกลับ
- เอกสารทางการ: [Cloud Run IAP](https://docs.cloud.google.com/run/docs/securing/identity-aware-proxy-cloud-run), [IAP signed headers](https://docs.cloud.google.com/iap/docs/signed-headers-howto), [Cloud Storage preconditions](https://docs.cloud.google.com/storage/docs/request-preconditions)
