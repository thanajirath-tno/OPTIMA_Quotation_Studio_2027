# OPTIMA Quotation Studio — Full system handoff · 4 ธันวาคม 2026

สำหรับคุณอาร์มและผู้พัฒนาระบบใหม่: เป้าหมายคือให้พนักงานใช้ Pricing, เอกสาร, Settings และงาน Admin เหมือน Site v107 โดยเข้าด้วยอีเมล OPTIMA + รหัสครั้งเดียว ไม่ต้องใช้บัญชี ChatGPT

**เริ่มบน Windows:** คลิกขวา ZIP → Extract All → เปิด START_HERE_TH.md ด้วย Notepad หรือโปรแกรมอ่าน Markdown เปิด guide/BRAND.html ด้วย Chrome เพื่อดูโลโก้และสีจริง
1. หากเริ่มโครงการใหม่ ให้ใช้เนื้อหา OPTIMA_v107_Cloud_Run_Port/ เป็นโค้ดตั้งต้นของโปรเจกต์ ในนั้นมี package.json, lockfile, Dockerfile, app/, db/ และ tests/ แล้ว ไม่ต้องให้ Gemini เขียนทั้งระบบใหม่ ถ้ามีโปรเจกต์อยู่แล้ว ให้ทำสำเนาก่อน แล้วเทียบไฟล์ตาม guide/INDEX.md ห้ามทับทันที
2. reference-source/ คือสำเนาซอร์ส v107 สำหรับเทียบเท่านั้น ไม่ต้องวางไว้ในโฟลเดอร์แอปที่จะ build และไม่ต้องส่งทั้งสองต้นไม้เป็น prompt ซ้ำ ๆ โครงการอ้างอิงตัดข้อมูลตั้งค่าของ Site และอีเมล bootstrap จริงออก ไม่ใช่ backup ข้อมูลลูกค้า
3. เปิด guide/FIRST_PROMPT.txt คัดลอกข้อความไปใช้ใน AI Studio หลังทำให้ต้นทางที่เลือกและไฟล์ที่ระบุเข้าถึงได้ หากรุ่นที่ใช้ไม่รับ ZIP ให้แตกไฟล์แล้วใช้โปรเจกต์/พื้นที่ทำงานที่มีซอร์สอยู่แล้ว ห้ามให้ AI เดาโค้ดจากชื่อไฟล์
4. ตรวจทีละช่วงตาม guide/ACCEPTANCE.md เอารายงานผลและรายการไฟล์ที่เปลี่ยนกลับมาตรวจ ก่อนเริ่มคำสั่งรอบใหม่ ไม่เชื่อมข้อมูลจริงในขั้นพัฒนา

**อ่านตามลำดับ:** SYSTEM.md → LOGIN_OTP.md → BRAND.html → OPTIMA_Create_Document_v107_TH.md → guide/ACCEPTANCE.md  
**ข้อแตกต่างที่ตั้งใจ:** v107 ใช้ ChatGPT; โค้ดตัวตั้งต้น Google ใช้ IAP/GCS; Email OTP คือข้อกำหนดใหม่ที่ต้องพัฒนา ไม่ได้เปิดใช้ด้วยการเปลี่ยนชื่อปุ่ม และคำสั่ง deploy ในคู่มือ Cloud Run เดิมเป็นของ IAP ไม่ใช่คู่มือเปิด OTP  
**หลักฐาน:** Site version 107 / commit fd3e9af103dc05389232c3a21bbb54b31bfcf90b; REFERENCE_TEST_RUN.txt และ port/VERIFICATION_TH.md เป็นผลทดสอบของรุ่นอ้างอิงเดิม ไม่ใช่ผลของโครงการใหม่หรือ OTP; ดู QA_THIS_PACK.txt สำหรับการตรวจรอบนี้
