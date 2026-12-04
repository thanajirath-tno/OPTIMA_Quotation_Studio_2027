# Copy index · v107
ดัชนีจาก source โดยตรง ไม่ใช่ dictionary ใหม่สำหรับแทนข้อความทุกบริบท เก็บตัวพิมพ์และ punctuation เดิม เงื่อนไข ternary ซ้อน ข้อความผสม และปุ่มที่เป็น literal เดี่ยวให้ดู JSX ตามตำแหน่งอ้างอิง

| key | TH | EN |
|---|---|---|
| builder | สร้างเอกสาร | Create Document |
| documents | เอกสารทั้งหมด | All Documents |
| logs | ประวัติการใช้งาน | Activity Log |
| save | บันทึกเอกสาร | Save Document |
| saving | กำลังบันทึก... | Saving... |
| saved | บันทึกแล้ว | Saved |
| print | พิมพ์ / PDF | Print / PDF |
| newDoc | เอกสารใหม่ | New Document |
| signOut | ออกจากระบบ | Sign Out |
| collapseSidebar | ย่อเมนูด้านข้าง | Collapse sidebar |
| expandSidebar | ขยายเมนูด้านข้าง | Expand sidebar |
| docInfo | ข้อมูลเอกสาร | Document Details |
| issuer | ข้อมูลผู้ออกเอกสาร | Document Issuer |
| client | ข้อมูลลูกค้า | Client Information |
| items | รายการและราคา | Items and Pricing |
| terms | เงื่อนไขและผู้ลงนาม | Terms and Signatories |
| preview | ตัวอย่างเอกสาร | Document Preview |
| addItem | เพิ่มรายการ | Add Item |
| search | ค้นหาเลขที่เอกสาร ลูกค้า รหัสโครงการ หรือ PO | Search document, customer, project or PO |
| noDocs | ยังไม่มีเอกสารที่บันทึก | No saved documents yet |
| noLogs | ยังไม่มีประวัติการใช้งาน | No activity recorded yet |
| open | เปิดเอกสาร | Open Document |
| delete | ยกเลิกเอกสาร | Cancel Document |
| deleting | กำลังดำเนินการ... | Processing... |
| deleteConfirm | ต้องการยกเลิกเอกสารนี้หรือไม่? เอกสารจะถูกเก็บไว้และ Admin สามารถกู้คืนได้ | Cancel this document? It will be archived and can be restored by an Admin. |
| deleteSuccess | ยกเลิกเอกสารเรียบร้อยแล้ว | Document cancelled successfully. |
| deleteError | ไม่สามารถยกเลิกเอกสารได้ | Unable to cancel the document. |
| priceMode | ราคาที่กรอก | Entered prices |
| exclude | ยังไม่รวม VAT | Exclude VAT |
| include | รวม VAT แล้ว | Include VAT |
| gross | มูลค่ารวมก่อนส่วนลด | Gross Amount |
| discount | ส่วนลด | Discount |
| showDiscount | แสดงส่วนลดในเอกสาร | Show discounts on document |
| showDiscountHelp | ปิดเพื่อซ่อนรายละเอียดส่วนลดในตัวอย่างและไฟล์ PDF โดยยังคำนวณส่วนลดตามเดิม | Turn off to hide discount details in the preview and PDF. Discount calculations remain unchanged. |
| beforeVat | ราคาก่อน VAT | Amount before VAT |
| vat | ภาษีมูลค่าเพิ่ม | Value Added Tax |
| total | ยอดสุทธิ | Grand Total |
| perItemDiscount | ส่วนลด | Discount |
| docDiscount | ส่วนลดท้ายเอกสาร | Document Discount |
| valid | ใช้ได้ถึงวันที่ | Valid Until |
| due | กำหนดชำระ | Payment Due Date |
| paid | วันที่รับชำระ | Payment Date |
| paymentTerms | เงื่อนไขการชำระเงิน | Payment Terms |
| paymentDetails | รายละเอียดการชำระเงิน | Payment Details |
| quotation | ใบเสนอราคา | QUOTATION |
| invoice | ใบแจ้งหนี้ | INVOICE |
| receipt | ใบเสร็จรับเงิน | RECEIPT |
| customer | ลูกค้า | Customer |
| issuedBy | ผู้ออกเอกสาร | Issued By |
| acceptedBy | ผู้มีอำนาจฝั่งลูกค้า | Client Authorized Signatory |
| authorizedBy | ผู้มีอำนาจฝั่ง OPTIMA | OPTIMA Authorized Signatory |
| upload | อัปโหลดลายเซ็น OPTIMA | Upload OPTIMA Signature |
| session | ผู้ใช้งาน | Signed in as |
| required | กรุณากรอกเลขที่เอกสาร บริษัทลูกค้า และวันที่ออกเอกสาร | Document number, client company and issue date are required. |
| loadError | ไม่สามารถโหลดข้อมูลได้ | Unable to load data. |
| saveError | ไม่สามารถบันทึกเอกสารได้ | Unable to save the document. |
| saveSuccess | บันทึกเอกสารเรียบร้อยแล้ว | Document saved successfully. |
| archive | ถังเก็บเอกสาร | Document Archive |
| activeDocs | เอกสารใช้งาน | Active Documents |
| restore | กู้คืน | Restore |
| restoreSuccess | กู้คืนเอกสารเรียบร้อยแล้ว | Document restored successfully. |
| exportCsv | ส่งออก CSV | Export CSV |
| backupJson | สำรอง JSON | Backup JSON |

## app/workspace.tsx

| บรรทัด | TH | EN |
|---|---|---|
| 66 | อบรม | Training |
| 66 | หลักสูตรฝึกอบรมภายในองค์กร | In-house Training Program |
| 66 | วัน | Day |
| 71 | โครงการ | Project |
| 74 | รายละเอียดงวด / เงื่อนไขเรียกเก็บ | Billing details / Payment terms |
| 142 | th-TH | en-US |
| 143 | th-TH | en-US |
| 144 | th-TH | en-GB |
| 154 | ประเภทรายการ | Item type |
| 154 | จำนวน × ราคาต่อหน่วย | Quantity × Unit Price |
| 154 | จำนวนเงิน | Amount |
| 154 | ข้อความเท่านั้น | Free Text |
| 155 | หมวด | Category |
| 156 | การแสดงจำนวนเงิน | Amount display |
| 156 | จำนวนเงิน (คิดเงินตามปกติ) | Amount (billable) |
| 157 | ไม่คิดเงิน | No charge |
| 157 | ไม่นำรายการนี้ไปคำนวณยอดรวม ส่วนลด หรือ VAT ระบบเก็บราคาเดิมไว้เมื่อเปลี่ยนกลับเป็นจำนวนเงิน | Excluded from totals, discounts and VAT. Previous prices are retained when switching back to Amount. |
| 158 | รายการ | Description |
| 158 | รายการ | Description |
| 159 | จำนวน | Quantity |
| 159 | หน่วย | Unit |
| 159 | ราคาต่อหน่วย | Unit Price |
| 160 | จำนวนเงิน | Amount |
| 161 | ราคาต่อหน่วยหลังส่วนลด | Unit Price after Discount |
| 161 | ราคาต่อหน่วยหลังส่วนลด | Unit Price after Discount |
| 161 | ราคาเดิมมีทศนิยมเกิน 2 ตำแหน่ง ปรับราคาเต็มเป็น 2 ตำแหน่งก่อนกำหนดราคาสุทธิ | This legacy price has more than 2 decimals. Edit the full unit price to 2 decimals before setting a net price. |
| 161 | ฐาน VAT เดียวกับราคาต่อหน่วย · ยอดยึดราคาที่กรอก ส่วนลดปัด 6 ตำแหน่ง | Same VAT basis as Unit Price. Totals use the entered net price; the rate is rounded to 6 decimals. |
| 161 | ราคาคำนวณแสดง 2 ตำแหน่ง · แก้ช่องนี้เพื่อกำหนดราคาสุทธิต่อหน่วย | Calculated unit price shown to 2 decimals. Edit here to set the net unit price. |
| 162 | ส่วนลด | Discount |
| 163 | รายละเอียด | Details |
| 163 | รายละเอียด | Details |
| 424 | ทำสำเนาเป็นร่างใหม่ | Duplicate as draft |
| 425 | ทำสำเนา | Duplicate |
| 444 | มีการแก้ไขที่ยังไม่บันทึก ต้องการทำต่อและแทนฉบับร่างนี้หรือไม่? | You have unsaved changes. Continue and replace this draft? |
| 466 | วัน | Day |
| 517 | เบราว์เซอร์สำรองฉบับร่างได้ไม่ครบ กรุณาบันทึกเอกสารก่อนรีเฟรชหรือปิดหน้า | Browser draft backup is incomplete. Save your documents before refreshing or closing this page. |
| 523 | สำรองข้อมูล Pricing ไม่ได้ กรุณาสร้างและบันทึก Quotation ก่อนปิดหน้า | Pricing backup is unavailable. Create and save a quotation before closing this page. |
| 527 | พบฉบับร่างรุ่นเก่าที่ไม่ระบุบัญชีเจ้าของ ระบบเก็บต้นฉบับไว้และยังไม่นำเข้า เพื่อป้องกันข้อมูลข้ามบัญชี | An older draft has no verified account owner. Its original copy is preserved and has not been imported to prevent cross-account exposure. |
| 586 | เนื้อหามากเกินไปสำหรับหน้าเดียวที่อ่านได้ กรุณาเลือกหลายหน้า | Too much content for a readable single page. Choose the multiple-page layout. |
| 629 | นำเข้าข้อมูลลูกค้าและผู้ออกเอกสารแล้ว ยอดรับชำระยังคงเดิม กรุณากรอกยอดของงวดนี้ | Customer and issuer details imported. Payment amounts are unchanged; enter this payment's service amount. |
| 639 | กรอกตัวเลขท้ายเลขเอกสารให้ครบ | Enter the numeric document suffix. |
| 738 | ต้นฉบับมีความละเอียดราคาเดิม กรุณาตรวจสอบก่อนสร้างเอกสารใหม่ | Legacy precision requires manual review before making a new document. |
| 743 | สร้างสำเนาเป็นร่างใหม่แล้ว กรุณากรอกเลขที่ ตรวจวันที่และยอดเงิน แล้วเลือกเอกสารอ้างอิงใหม่ถ้ามี ลายเซ็นเดิมไม่ถูกคัดลอก | Copied as a new draft. Enter a new number, review dates and amounts, and reselect any references. The original signature was not copied. |
| 805 | พบฉบับร่างที่ยังไม่บันทึกและไม่อ้างอิงเอกสาร ต้องการกลับไปทำฉบับร่างนั้นต่อหรือไม่? | An unsaved, unlinked draft is available. Resume that draft? |
| 898 | รายละเอียดมีความยาวมาก จึงคงแยกรายการไว้ครบถ้วน กรอกยอดเรียกเก็บเอง | Long scope preserved as separate items. Enter the billing amounts yourself. |
| 898 | ฉบับร่างใหม่: กรอกยอดของงวด ข้อมูลในแท็บเดิมยังเก็บไว้ | New draft: enter this installment amount. Your other tab is preserved. |
| 902 | นำรายละเอียดจาก Quotation มาแทนรายการ Invoice ปัจจุบันหรือไม่? ระบบจะล้างยอด จำนวนที่แสดง ส่วนลดของรายการและส่วนลดท้ายเอกสาร ให้กรอกใหม่ ระบบจะนำข้อมูลลูกค้า สกุลเงิน และผู้ออกเอกสารจาก Quotation มาด้วย โดยไม่แก้ Quotation ต้นฉบับ | Replace the current Invoice items with quotation details? Item amounts, quantity display, item discounts and document discount will be cleared for fresh entry. Customer, currency and issuer fields will also be copied from the quotation. The original quotation is preserved. |
| 910 | Quotation ต้นฉบับไม่พร้อมใช้งาน | Source quotation is unavailable. |
| 914 | นำเข้ารายละเอียด ลูกค้า และผู้ออกเอกสารแล้ว กรอกยอดของงวดได้เอง | Scope, customer and issuer imported. Enter this installment's amount. |
| 922 | รองรับ PNG, JPG, WebP ขนาดไม่เกิน 1.5 MB | Use PNG, JPG or WebP up to 1.5 MB. |
| 925 | อ่านไฟล์ลายเซ็นไม่สำเร็จ กรุณาเลือกไฟล์ใหม่ | Unable to read the signature. Select the file again. |
| 937 | ข้อมูลนี้ใช้สูตรหรือความละเอียดเดิม การสร้างฉบับใหม่จะเปลี่ยนยอด กรุณาแก้เอกสารเดิมโดยตรง ระบบยังไม่แปลงข้อมูล | These legacy inputs would change totals or precision in a new document. Edit the original quotation directly; no conversion has been made. |
| 942 | Quotation มีรายการที่ Pricing ไม่รองรับ กรุณาแก้ในเอกสารโดยตรง | Quotation contains unmatched items. Edit the document directly to preserve all items. |
| 962 | นำข้อมูลราคามาสร้าง Quotation แล้ว กรุณากรอกข้อมูลลูกค้าและเลขที่เอกสาร | Pricing transferred to a new quotation. Complete the client details and document number. |
| 968 | Pricing มีข้อมูลที่แก้ไขค้างอยู่ ต้องการแทนด้วยข้อมูลจาก Quotation นี้หรือไม่? | Pricing has pending edits. Replace them with this quotation's inputs? |
| 977 | กรุณารอโหลดการตั้งค่าหรือลองใหม่ในเมนูตั้งค่า | Wait for settings to load or retry in Settings. |
| 979 | Pricing มีงานค้างที่ยังไม่บันทึก ต้องการล้างเพื่อเริ่ม Quotation ใหม่หรือไม่? | Pricing has unsaved work. Clear it to start a new quotation? |
| 1029 | มีฉบับร่างที่ยังไม่บันทึก ต้องการออกจากระบบหรือไม่? ระบบจะเก็บสำเนากู้คืนของบัญชีนี้ไว้ | There are unsaved drafts. Sign out? Account recovery copies will be preserved. |
| 1038 | เมนูหลัก | Main navigation |
| 1040 | สร้าง | Create |
| 1041 | เอกสาร | Docs |
| 1042 | ประวัติ | Activity |
| 1044 | ตั้งค่า | Settings |
| 1044 | ตั้งค่า | Settings |
| 1051 | ภาษีหัก ณ ที่จ่าย / 50 ทวิ | Withholding tax / 50 Tawi |
| 1051 | ตั้งค่า | Settings |
| 1051 | คำนวณราคา ตรวจสอบ Margin และเตรียมข้อมูลสำหรับ Quotation | Calculate pricing, check margin and prepare quotation data |
| 1051 | ยังไม่ได้ระบุเลขที่เอกสาร | Document number not entered |
| 1051 | กำลังโหลด… | Loading… |
| 1051 | ฉบับย้อนหลัง · อ่านอย่างเดียว | Historical · read only |
| 1051 | มีการเปลี่ยนแปลงที่ยังไม่บันทึก | Unsaved changes |
| 1051 | บันทึกแล้ว | Saved |
| 1051 | ฉบับร่างใหม่ | New draft |
| 1053 | active |  |
| 1054 | สร้าง Quotation | Create Quotation |
| 1054 | สร้าง Quotation | Create Quotation |
| 1054 | สร้างเอกสาร | Create |
| 1055 | ใหม่ | New |
| 1055 | ทำสำเนาจากฉบับที่บันทึกไว้ | Duplicate the saved version |
| 1055 | บันทึก | Save |
| 1057 | มุมมองพื้นที่ทำงาน | Workspace view |
| 1060 | เลือกรูปแบบ PDF | Choose PDF layout |
| 1060 | เลือกรูปแบบการจัดหน้าเมื่อเนื้อหาเกิน 1 หน้า | Choose how content is arranged when it exceeds one page. |
| 1060 | ปิด | Close |
| 1060 | บีบให้เหลือ 1 หน้า | Fit to one page |
| 1060 | ลดขนาดเอกสารอัตโนมัติให้พอดีกระดาษ A4 หน้าเดียว | Automatically scales the document to one A4 page. |
| 1060 | จัดหน้าอัตโนมัติหลายหน้า | Arrange across pages |
| 1060 | แสดงเนื้อหาครบทุกหน้า และทำซ้ำหัวกระดาษเมื่อขึ้นหน้าใหม่ | Keeps all content and repeats the header on every page. |
| 1068 | ฉบับร่างใหม่ | New draft |
| 1069 | สถานะรับชำระ | Payment status |
| 1069 | กำลังตรวจสอบ… | Checking… |
| 1070 | สถานะรับชำระ (จากเอกสารที่บันทึกแล้ว) | Payment status (saved documents) |
| 1071 | ตรวจยอดอีกครั้ง | Refresh payment status |
| 1072 | เงินรับตาม Receipt | Cash recorded on receipts |
| 1072 | ภาษีหัก ณ ที่จ่ายตาม Receipt | Withholding recorded on receipts |
| 1072 | ยอดคงเหลือรวม VAT (หลังตัดชำระเงินรับและภาษีหัก) | Outstanding including VAT (after cash and withholding credits) |
| 1072 | กำลังตรวจสอบยอดรับชำระ… | Checking payments… |
| 1073 | สถานะนี้ไม่เปลี่ยนสถานะเอกสาร Invoice และไม่แก้ Quotation อัตโนมัติ | This does not change the invoice document status or modify its quotation. |
| 1075 | ประวัติและข้อมูลภายใน | History & internal information |
| 1075 | ประวัติ Revision | Revision history |
| 1075 | ฉบับล่าสุด | Current version |
| 1080 | เลขที่เอกสาร * | Document No. * |
| 1080 | เลขที่เอกสารเดิมจะคงไว้เมื่อแก้ไขเอกสารนี้ | Legacy document number remains unchanged |
| 1080 | ตัวเลขท้ายเลขเอกสาร | Numeric document suffix |
| 1081 | สถานะเอกสาร | Document Status |
| 1082 | วันที่ออกเอกสาร * | Issue Date * |
| 1085 | รายละเอียดโครงการเพิ่มเติม | Additional project details |
| 1085 | รหัสโครงการ · PO · สาขา (ไม่บังคับ) | Project code · PO · branch (optional) |
| 1085 | รหัสโครงการ | Project code |
| 1085 | เลข PO / อ้างอิงลูกค้า | Client PO / reference |
| 1085 | สาขาลูกค้า | Customer branch |
| 1086 | อ้างอิง Quotation (ไม่บังคับ) | Source Quotation (optional) |
| 1086 | เชื่อมเฉพาะเลขอ้างอิง ไม่เปลี่ยนยอดของงวดที่กรอก | Links the reference number only; it does not overwrite the entered installment amount. |
| 1088 | รูปแบบรายละเอียดจาก Quotation | Quotation details layout |
| 1088 | รวมรายละเอียดเป็นรายการเดียว | Combine scope into one item |
| 1088 | แยกรายการตาม Quotation | Keep separate quotation items |
| 1089 | นำเข้ารายละเอียด Quotation | Import quotation details |
| 1090 | คัดลอกเฉพาะชื่อและรายละเอียด ไม่คัดลอกยอด จำนวน ราคา หรือส่วนลด ข้อความแก้ได้อิสระ เช่น 50% / งวดที่ 1 ไม่ใช้คำนวณยอด | Copies scope text only, without amounts, quantities, prices or discounts. Text such as 50% / first installment is editable and does not calculate the amount. |
| 1092 | Revision ของเอกสารอ้างอิง | Referenced source revisions |
| 1092 | เอกสารเดิมไม่ได้บันทึก Revision ของต้นฉบับ ระบบคงเลขอ้างอิงเดิมโดยไม่อนุมานประวัติย้อนหลัง | This legacy document did not record a source revision. Its original references are preserved without inferring history. |
| 1092 | ข้อมูลอ้างอิงนี้คงเดิมเมื่อแก้ต้นฉบับ การสลับแท็บเปิดฉบับล่าสุดเพื่อทำงาน | These references remain fixed when sources are amended. Switching tabs opens the current working document. |
| 1093 | วิธีชำระเงิน | Payment Method |
| 1093 | เช่น โอนเงิน | e.g. Bank transfer |
| 1093 | เลขที่รายการชำระเงิน | Payment Reference |
| 1093 | อ้างอิงใบแจ้งหนี้ | Related Invoice No. |
| 1094 | กำลังตรวจยอด Invoice… | Checking invoice balance… |
| 1094 | ลองใหม่ | Retry |
| 1094 | ยอด Invoice รวม VAT | Invoice incl. VAT |
| 1094 | ชำระแล้ว รวมภาษีหัก ณ ที่จ่าย | Settled incl. withholding |
| 1094 | ยอดคงเหลือ รวม VAT | Outstanding incl. VAT |
| 1094 | มูลค่าบริการคงเหลือก่อน VAT | Outstanding before VAT |
| 1094 | ยอดที่แสดงอ้างอิง Receipt ที่บันทึกและยืนยันแล้ว รวมฉบับปัจจุบันหากยืนยันแล้ว ไม่คัดลอกยอดเต็มอัตโนมัติ | Balances include saved confirmed Receipts, including this Receipt if already confirmed. Amounts are never copied automatically. |
| 1094 | ใช้ข้อมูลลูกค้า / ผู้ออกเอกสารจาก Invoice | Use invoice customer / issuer details |
| 1095 | บันทึก Draft ระหว่างเตรียมเอกสาร เลือก Paid เมื่อได้รับเงินจริงแล้ว ระบุวันที่ วิธีรับชำระ และเลขอ้างอิงสำหรับโอนเงิน เช็ค หรือบัตร | Keep Draft while preparing. Select Paid only after receiving payment. Enter the payment date, method and a reference for bank transfer, cheque or card. |
| 1098 | แก้ไขข้อมูลผู้ออกเอกสาร | Edit document issuer |
| 1098 | ชื่อ–นามสกุล | Full Name |
| 1098 | ตำแหน่ง | Position |
| 1098 | โทรศัพท์ | Phone |
| 1098 | อีเมล | Email |
| 1100 | แทนข้อมูลลูกค้าและผู้ติดต่อในฉบับนี้ด้วยข้อมูลที่เลือกหรือไม่? | Replace this document’s customer and contact fields with the selection? |
| 1101 | ข้อมูลลูกค้าในเอกสาร | Document customer details |
| 1101 | ชื่อบริษัท * | Company Name * |
| 1101 | ที่อยู่บริษัท | Registered Address |
| 1101 | เลขประจำตัวผู้เสียภาษี | Tax ID |
| 1101 | ผู้ประสานงาน | Contact Person |
| 1101 | โทรศัพท์ | Phone |
| 1101 | อีเมล | Email |
| 1104 | เอกสารรองรับสูงสุด 500 รายการ | A document supports up to 500 items. |
| 1105 | แสดงชื่อหลักสูตร / โปรแกรมในเอกสาร | Show Course / Program in document |
| 1106 | ชื่อหลักสูตร / โปรแกรม | Course / Program Title |
| 1106 | ชื่อหลักสูตร / โปรแกรม | Course / Program Title |
| 1107 | สกุลเงิน | Currency |
| 1109 | รูปแบบตารางในเอกสาร | Document table display |
| 1109 | ราคาเต็มและราคาหลังส่วนลด | Full and discounted prices |
| 1109 | แสดงคอลัมน์ส่วนลด | Discount column shown |
| 1109 | ซ่อนคอลัมน์ส่วนลด | Discount column hidden |
| 1110 | รูปแบบส่วนลด | Discount presentation |
| 1110 | แสดงอัตราส่วนลด (%) | Discount percentage (%) |
| 1110 | ราคาเต็มและราคาหลังส่วนลด (แยกบรรทัด) | Full and discounted prices (separate lines) |
| 1111 | ขีดฆ่าราคาเต็มไว้บรรทัดบน และแสดงราคาหลังส่วนลดบรรทัดล่าง ทั้งราคาต่อหน่วยและจำนวนเงิน โดยยอดสรุปไม่เปลี่ยนแปลง | Original prices are struck through above discounted prices in Unit Price and Amount. Summary totals remain unchanged. |
| 1112 | แสดงคอลัมน์ส่วนลดในตาราง | Show discount column in item table |
| 1112 | ปิดเพื่อซ่อนเฉพาะคอลัมน์ส่วนลดในตาราง โดยสรุปยอดยังแสดงส่วนลดตามจริง | Hide only the table column; the summary still shows all applied discounts. |
| 1112 | แสดงคอลัมน์ส่วนลดในตาราง | Show discount column in item table |
| 1113 | จำนวนเงินที่แสดงในตาราง | Amount shown in item table |
| 1113 | ราคาเต็มก่อนส่วนลด | Full price before discount |
| 1113 | ราคาหลังส่วนลด | Price after discount |
| 1113 | เปลี่ยนเฉพาะจำนวนเงินในตาราง ไม่กระทบยอดสรุปหรือการคำนวณ | Changes only the table amount, not the summary or calculations. |
| 1116 | ไม่คิดเงิน · ไม่นำไปคำนวณ | No charge · excluded from totals |
| 1116 | ข้อความ · ไม่นำไปคำนวณ | Text · excluded from totals |
| 1116 | จำนวนเงินโดยตรง | Direct amount |
| 1116 | เลื่อนรายการขึ้น | Move item up |
| 1116 | เลื่อนขึ้น | Move up |
| 1116 | เลื่อนรายการลง | Move item down |
| 1116 | เลื่อนลง | Move down |
| 1116 | ลบรายการ | Remove item |
| 1116 | ลบรายการ | Remove item |
| 1121 | (ไม่บังคับ) | (optional) |
| 1121 | สกุลเงิน | Currency |
| 1122 | ภาษีหัก ณ ที่จ่าย 3% | Withholding tax 3% |
| 1122 | คำนวณจากค่าบริการหลังส่วนลดก่อน VAT และหักจากยอดชำระ ตรวจสอบประเภทบริการ ผู้จ่าย และเงื่อนไขการจ่ายก่อนออกเอกสาร | Calculated on the discounted service amount before VAT and deducted from the payment due. Check the payer, service type and payment terms before issuing. |
| 1122 | ใช้ภาษีหัก ณ ที่จ่าย 3% | Apply 3% withholding tax |
| 1123 | รูปแบบตารางในเอกสาร | Document table display |
| 1123 | แสดงคอลัมน์ส่วนลด | Discount column shown |
| 1123 | ซ่อนคอลัมน์ส่วนลด | Discount column hidden |
| 1124 | รูปแบบส่วนลด | Discount presentation |
| 1124 | อัตราส่วนลด (%) | Discount percentage (%) |
| 1124 | ราคาเต็มและราคาสุทธิ แยกบรรทัด | Full and discounted prices (separate lines) |
| 1125 | แสดงคอลัมน์ส่วนลดในตาราง | Show discount column in item table |
| 1125 | ปิดเพื่อซ่อนเฉพาะคอลัมน์ส่วนลดในตาราง โดยสรุปยอดยังแสดงส่วนลดตามจริง | Hide only the table column; the summary still shows all applied discounts. |
| 1125 | แสดงคอลัมน์ส่วนลดในตาราง | Show discount column in item table |
| 1126 | จำนวนเงินที่แสดงในตาราง | Amount shown in item table |
| 1126 | ราคาเต็มก่อนส่วนลด | Full price before discount |
| 1126 | ราคาหลังส่วนลด | Price after discount |
| 1126 | เปลี่ยนเฉพาะจำนวนเงินในตาราง ไม่กระทบยอดสรุปหรือการคำนวณ | Changes only the table amount, not the summary or calculations. |
| 1128 | ข้อความ · ไม่นำไปคำนวณ | Text · excluded from totals |
| 1128 | จำนวนเงินโดยตรง | Direct amount |
| 1129 | เลื่อนรายการขึ้น | Move item up |
| 1130 | เลื่อนรายการลง | Move item down |
| 1131 | ลบรายการ | Remove item |
| 1134 | รูปแบบรายการ | Item type |
| 1137 | จำนวน × ราคาต่อหน่วย (โครงการ / วัน / หน่วย) | Quantity × unit price (projects / days / units) |
| 1137 | จำนวนเงินโดยตรง / ยอดของงวด | Direct amount / installment amount |
| 1137 | ข้อความอย่างเดียว (ไม่นำไปคำนวณ) | Free text only (excluded from totals) |
| 1138 | หมวด | Category |
| 1139 | รายการ (Free Text) | Description (Free Text) |
| 1139 | รายการ (Free Text) | Description (Free Text) |
| 1141 | จำนวน | Quantity |
| 1142 | หน่วย | Unit |
| 1142 | โครงการ / วัน / คน | Project / Day / Participant |
| 1143 | ราคาต่อหน่วย | Unit Price |
| 1145 | ราคาต่อหน่วยหลังส่วนลด | Unit Price after Discount |
| 1146 | จำนวนเงิน / ยอดของงวด | Amount / installment |
| 1147 | จำนวนที่แสดง (Free Text, ไม่บังคับ) | Quantity display (Free Text, optional) |
| 1147 | เช่น 1 โครงการ / งวดที่ 1 | e.g. 1 project / first installment |
| 1148 | (ไม่บังคับ) | (optional) |
| 1149 | รายละเอียด (Free Text) | Details (Free Text) |
| 1149 | รายละเอียด (Free Text) | Details (Free Text) |
| 1155 | หมายเหตุ | Notes |
| 1155 | หมายเหตุ | Notes |
| 1155 | ตำแหน่ง | Position |
| 1155 | ตำแหน่ง | Position |
| 1155 | ยังไม่มีลายเซ็น | No signature uploaded |
| 1155 | กำลังอ่านไฟล์ลายเซ็น… | Reading signature… |
| 1155 | นำออก | Remove |
| 1158 | ขนาดตัวอย่างเอกสาร | Preview zoom |
| 1158 | พอดีความกว้าง | Fit width |
| 1162 | เครื่องมือ | Tools |
| 1163 | หน้ารายการเอกสาร | Document pagination |
| 1163 | ก่อนหน้า | Previous |
| 1163 | ช่วงรายการเอกสาร | Document result range |
| 1163 | ถัดไป | Next |
| 1164 | ตัวกรอง | Filters |
| 1164 | ประเภทเอกสาร | Document type filter |
| 1164 | ทุกประเภท | All types |
| 1164 | สถานะ | Status filter |
| 1164 | ทุกสถานะ | All statuses |
| 1164 | สกุลเงิน | Currency filter |
| 1164 | ทุกสกุลเงิน | All currencies |
| 1164 | ผู้สร้าง / ผู้ออกเอกสาร | Creator / issuer filter |
| 1164 | ออกตั้งแต่วันที่ | Issued from |
| 1164 | ออกถึงวันที่ | Issued through |
| 1164 | ล้างตัวกรอง | Clear filters |
| 1165 | วันที่ | Date |
| 1165 | แก้ไขล่าสุดโดย | Last updated by |
| 1165 | ไม่พบเอกสารตามตัวกรองที่เลือก | No documents match these filters. |
| 1174 | เก็บเอกสารไว้ | Keep Document |
| 1175 | ยืนยันการยกเลิก | Confirm Cancellation |
| 1185 | เพิ่มรายการ | Add Item |
| 1185 | แทรกรายการด้านล่าง | Insert Item Below |
| 1196 | สำนักงานใหญ่ · เลขประจำตัวผู้เสียภาษี | Head Office · Tax ID |
| 1196 | โทร. | Tel: |
| 1201 | เลขประจำตัวผู้เสียภาษี | Tax ID |
| 1201 | เรียน  | Attn:  |
| 1201 | วันที่ออกเอกสาร | Issued Date |
| 1201 | อ้างอิงใบเสนอราคา | Quotation Ref. |
| 1201 | วิธีชำระ | Payment |
| 1201 | รหัสโครงการ | Project |
| 1201 | PO / อ้างอิง | Client PO / Ref. |
| 1206 | หลักสูตร / โปรแกรม | Course / Program |
| 1210 | ราคาเต็ม | Full price |
| 1210 | ราคาหลังส่วนลด | Net price |
| 1219 | รายการ | Item |
| 1219 | จำนวน | Qty |
| 1219 | ราคาต่อหน่วย | Unit Price |
| 1219 | จำนวนเงิน | Amount |
| 1245 | รายการ | Item |
| 1245 | จำนวน / รายละเอียด | Qty / Details |
| 1245 | ราคาต่อหน่วย | Unit Price |
| 1245 | จำนวนเงิน | Amount |
| 1266 | หักภาษี ณ ที่จ่าย 3% (ก่อน VAT) | Less: withholding tax 3% (before VAT) |
| 1267 | เงินรับจริงหลังหักภาษี | Cash Received After Withholding |
| 1267 | ยอดชำระหลังหักภาษี | Amount Due After Withholding |
| 1270 | หมายเหตุ | Notes |

## app/workspace-ui.tsx

| บรรทัด | TH | EN |
|---|---|---|
| 9 | ส่วนของเอกสาร | Document sections |
| 14 | รายการใหม่ | New item |

## app/source-document-picker.tsx

| บรรทัด | TH | EN |
|---|---|---|
| 10 | โหลดเอกสารไม่สำเร็จ กรุณาลองใหม่ | Cannot load documents. Retry. |
| 13 | ค้นหาเอกสารอ้างอิง | Search source documents |
| 13 | ค้นหาเลขเอกสาร / ลูกค้า | Search document number / customer |
| 14 | ค้นหาลูกค้าทุกราย | Search all customers |
| 15 | เลือกเอกสาร (ไม่บังคับ) | Select a document (optional) |
| 16 | ก่อนหน้า | Previous |
| 16 | กำลังโหลด… | Loading… |
| 16 | ไม่พบเอกสาร | No documents found |
| 16 | ถัดไป | Next |
| 16 | ลองใหม่ | Retry |

## app/rich-text-surface.tsx

| บรรทัด | TH | EN |
|---|---|---|
| 25 | ข้อความยาวหรือซ้อนกันเกินขีดจำกัด | Text exceeds the length or nesting limit |
| 31 | ข้อความยาวเกินขีดจำกัด | Text exceeds the field limit |
| 42 | ตัวหนา | Bold |
| 43 | ตัวเอียง | Italic |
| 44 | ขีดเส้นใต้ | Underline |
| 46 | รายการหัวข้อย่อย | Bullet list |
| 47 | รายการลำดับเลข | Numbered list |
| 48 | ลดระยะเยื้อง | Decrease indent |
| 49 | เพิ่มระยะเยื้อง | Increase indent |
| 51 | ชิดซ้าย | Align left |
| 52 | กึ่งกลาง | Align center |
| 53 | ชิดขวา | Align right |
| 55 | ขนาดข้อความ | Text size |
| 55 | เล็ก | Small |
| 55 | ปกติ | Normal |
| 55 | ใหญ่ | Large |
| 56 | ระยะบรรทัดและย่อหน้า | Line and paragraph spacing |
| 56 | กระชับ (1.4) | Compact (1.4) |
| 56 | ปกติ (1.5) | Normal (1.5) |
| 56 | โปร่ง (1.75) | Relaxed (1.75) |
| 58 | ล้างรูปแบบ | Clear formatting |
| 59 | เลิกทำ | Undo |
| 60 | ทำซ้ำ | Redo |

## app/signature-size-control.tsx

| บรรทัด | TH | EN |
|---|---|---|
