# System specification | ขอบเขตเต็ม
เมื่อ prose กับ implementation ไม่ตรง ให้ยึดซอร์ส Site v107 สำหรับพฤติกรรมเดิม และ LOGIN_OTP.md สำหรับการระบุตัวตนใหม่เท่านั้น ห้ามเพิ่ม workflow อนุมัติ Vincent สำหรับเอกสารขายเพียงเพราะมีชื่อ Vincent เป็นผู้ลงนาม

| หน้าจอ | งานของผู้ใช้และเงื่อนไข | แหล่งตัดสินรายละเอียด |
|---|---|---|
| Login / Access | เลือก TH/EN; เข้าได้เฉพาะอีเมลบริษัทที่ได้รับสิทธิ์; หลังยืนยันโหลดข้อมูลสิทธิ์ โปรไฟล์และค่าเริ่มต้น ให้แยกกำลังโหลด/เข้าไม่ได้/ระบบขัดข้อง | app/studio-login.tsx, site-gate.tsx, page.tsx, lib/startup.ts + LOGIN_OTP.md |
| Pricing Calculator | ตั้งลูกค้า จำนวนวัน ผู้เรียน หน่วยเตรียมงาน; แก้ค่าจำนวน ราคา ส่วนลดรายบรรทัด ส่วนลดท้าย VAT สกุลเงิน ต้นทุน และเกณฑ์กำไร; สรุปยอดลูกค้าและผลกำไรภายใน; Create Quotation จากแถบบน | app/pricing-calculator.tsx, lib/pricing-calculator-state.ts |
| Create Document | 3 ขั้นใน editor, 3 โหมดมุมมอง, 3 ประเภทเอกสารอิสระ; คัดลอกขอบเขตงานและแยกร่างตามครอบครัว; เวอร์ชันและสถานะ; rich text/signature/preview/PDF | คู่มือ OPTIMA_Create_Document_v107_TH.md, COPY_INDEX.md, app/workspace.tsx |
| All Documents | ดูรายการใช้งานและ archive, ค้นเลขเอกสาร/ลูกค้า/รหัสโครงการ/PO, กรองและเปิดรายการ, duplicate จากฉบับที่บันทึก; admin ยกเลิกพร้อมยืนยันและกู้คืนตามเงื่อนไข; ไม่ลบจริง ไม่ยกเลิกเอกสารลูกต่อกันเอง | workspace.tsx, lib/document-list.ts, document-copy.ts, app/api/documents/ |
| Activity | Admin ตรวจเหตุการณ์ ผู้กระทำ เวลา เลขเอกสาร รายละเอียด ตัวกรองและหน้าถัดไป ใช้ข้อมูลที่ server บันทึก ไม่สร้าง log ด้วยการแสดงหน้าใหม่ซ้ำ | app/activity-view.tsx, lib/activity-filter.ts, view-audit.ts |
| Settings ส่วนบุคคล | issuer profile และค่าเริ่มต้นภาษา/สกุลเงิน/ฐาน VAT/เงื่อนไข ใช้เมื่อสร้างใหม่; ผู้ใช้แก้เองได้ ไม่ย้อนแก้ฉบับออกแล้ว เตือนก่อนทิ้งค่าที่ยังไม่บันทึก | app/settings-panel.tsx, issuer-profile.tsx, lib/settings.ts |
| ข้อมูลบริษัท/ผู้ลงนามและ directory | บริษัท TH/EN ที่อยู่ เลขภาษี โทรศัพท์ ผู้ลงนามเริ่มต้น Vincent Pourre / Managing Director; เรียกข้อมูลลูกค้า/รายการผ่าน directory; ใช้กติกาอ่าน/เขียนของ endpoint จริง เก็บ snapshot เมื่อสร้างเอกสาร | app/business-directory.tsx, lib/business-directory.ts, app/api/directory, settings |
| ผู้ใช้และสิทธิ์ | บทบาท ADMIN/USER, allowlist และ active flag แก้สิทธิ์ในแถวเดิมได้ ปิดใช้งานโดยไม่ลบเอกสาร; ข้อมูลเอกสารเป็นคลังร่วมของผู้มีสิทธิ์ ไม่กรองเป็นเอกสารส่วนตัวตามคนล็อกอิน | app/access-manager.tsx, app/api/users, lib/authorization.ts |
| สำรอง/กู้คืน/สุขภาพ storage | Admin ดูสถานะ/ข้อจำกัด ส่งออก backup ครบชุดหรือเป็น parts รวม permission, revision, signature, 50 ทวิ; ตรวจ checksum และขนาดก่อนรับคืน หยุดการเขียนระหว่างกู้คืนตามขั้นตอน ทดสอบใน storage แยก | public/docs/OPERATIONS_AND_RECOVERY.md, R2_STORAGE_RECOVERY.md, lib/backup-*.ts, app/api/recovery |
| 50 ทวิ | Admin แยกออกหนังสือให้คู่ค้าออกจากติดตามหนังสือที่ได้จากลูกค้า; คำนวณและบันทึกแยกจากยอดใน IN/RE ไม่ออก 50 ทวิ อัตโนมัติเพียงเพราะเปิด WHT | docs/withholding-operations.md, app/withholding-panel.tsx, lib/withholding*.ts |
| Export / print | CSV สำหรับข้อมูลตามสิทธิ์; PDF ขายใช้ browser print รอ font/image; 50 ทวิ ใช้ PDF template + ฟอนต์ฝังของตัวเอง; backup เป็นอีกเส้นทางหนึ่ง | app/api/export, lib/print-assets.ts, lib/withholding-pdf.ts, public/assets/wht/ |

## Pricing ที่ห้ามคำนวณแทนด้วย AI
ยอดเต็มสามบรรทัด: หน่วยเตรียม × prepRate, วัน × deliveryRate, ผู้เรียน × materialRate คิดส่วนลดแต่ละบรรทัดก่อนรวม หัก extraDiscount จากผลรวมสุทธิของรายการ แล้วคำนวณ VAT ตาม INCLUDE/EXCLUDE; ที่ Pricing ส่วนลดท้ายเป็น % แต่ในเอกสารเก็บเป็นจำนวนเงิน ค่าสุทธิต่อหน่วยที่เจาะจงต้องอยู่ครบเมื่อแปลงไปกลับ ต้นทุนตรง = วัน × trainerCost + preparationCost + ผู้เรียน × materialCost + travelCost + otherCost; กำไรขั้นต้น = ยอดก่อน VAT − ต้นทุน; margin = กำไร/ยอดก่อน VAT (ฐานเป็นศูนย์ใช้ 0) ไม่มีต้นทุนบวก/เกณฑ์ไม่ครบ/min > target = missing; margin < min = below; ต่ำกว่า target = approval; ถึง target = target เป็นสัญญาณบนเครื่องคำนวณ ไม่ใช่ระบบเซ็นอนุมัติ
เริ่ม session ใหม่ Pricing ว่าง; เปิด QT เดิมดึงเฉพาะที่ map ได้ ไม่ทำให้ Offered/Included กลายเป็นรายได้ ไม่ทับ Pricing ที่ผู้ใช้กำลังแก้โดยพลการ ต้นทุนและ margin ภายในห้ามออกในเอกสารลูกค้า

## เส้นทางเอกสาร
QT เสนอราคา → IN เรียกเก็บงวดจริง → RE ยืนยันค่าบริการที่ได้รับชำระ เลข QT/IN/RE-YYYYMM-ตัวเลขท้ายที่ผู้ใช้กรอก; ไม่คัดยอดเมื่อ import scope; Duplicate กับ import ไม่ใช่ปุ่มเดียวกัน ใช้เกณฑ์ยอดสะสม คงสถานะลูกหนี้แยกจากสถานะเอกสาร รวมเงินสด + WHT ในยอดตัดหนี้ และล็อก reference/revision ตามต้นฉบับ รายละเอียดช่องเลือก ส่วนลด 6/2 ตำแหน่ง Offered/Included ราคาเต็มขีดฆ่า Free Text และวิธีแบ่ง PDF ระบุในคู่มือ Create Document พร้อมชุดรับงาน 16 กรณี

## งานหลังบ้านและการกู้คืน
เอกสารขายที่บันทึกต้องมี revision; save ซ้ำหรือเขียนพร้อมกันต้องแยก retry ที่เหมือนเดิมออกจาก stale/conflict. การส่งออก CSV ไม่ใช่ backup; ตรวจ restore ว่าได้ users, records, attachments, logs และ history ตาม manifest ไม่เก็บ OTP/session ใน backup. แยกสิทธิ์เจ้าของ cloud ออกจาก app admin. ห้ามนำอีเมล bootstrap ตัวอย่างไปใช้จริง. เก็บ credentials ในระบบ secrets ของบริษัท ไม่ใส่ในไฟล์หรือ prompt.
สำหรับ 50 ทวิ: outgoing เตรียม → ตรวจทาน → ออกเลข WHT แยกจากเอกสารขาย → PDF สำเนาและใบแนบ; จัดการออกแทน/ยกเลิก/บันทึกนำส่งตามโมดูลเดิม Incoming อ้าง invoice/receipt และหลักฐาน → OPEN/RECEIVED/MISMATCH. การออกเอกสารไม่ใช่การยื่นแบบต่อกรมสรรพากร ใช้เกณฑ์บัญชีที่ได้รับอนุมัติ ไม่เพิ่มข้อวินิจฉัยภาษีใหม่
