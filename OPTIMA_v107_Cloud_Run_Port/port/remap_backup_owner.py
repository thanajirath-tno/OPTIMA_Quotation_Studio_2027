"""Create migration copies of a complete v3 ZIP set; never modify originals."""
import argparse, hashlib, json, re, zipfile
from pathlib import Path

LIMIT=32*1024*1024
EXPECTED={"documents.jsonl","revisions.jsonl","users.jsonl","audit.jsonl","sequences.jsonl","withholding.jsonl"}
p=argparse.ArgumentParser(description=__doc__)
p.add_argument("--from-email",required=True)
p.add_argument("--to-email",required=True)
p.add_argument("--output",required=True,type=Path)
p.add_argument("parts",type=Path,nargs="+")
a=p.parse_args()
old,new=a.from_email.strip().lower(),a.to_email.strip().lower()
def require(value,msg):
    if not value: raise SystemExit(msg)
def sha(data):return hashlib.sha256(data).hexdigest()
require(old!=new and all(re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',x) for x in (old,new)),"Explicit different email addresses are required")
require(len(a.parts)<=5000 and not a.output.exists(),"Use a new output directory and a single complete backup set")
manifests=[]
for part in a.parts:
    require(part.stat().st_size<=LIMIT,"Backup part is too large")
    with zipfile.ZipFile(part) as z:
        names=z.namelist()
        require(len(names)==len(set(names))<=3000 and sum(x.file_size for x in z.infolist())<=48*1024*1024,"Invalid ZIP limits")
        m=json.loads(z.read("manifest.json"))
        require(m["format"]=="optima-quotation-backup-v3" and m["accessScope"]["bootstrapAdmin"]==old,"Backup format or source administrator differs")
        require(set(m["entries"])==set(names)-{"manifest.json"} and EXPECTED<=set(names),"Unexpected manifest members")
        for name,stats in m["entries"].items():
            require(name in EXPECTED or re.fullmatch(r"signatures/[0-9a-f-]{36}\.(png|jpeg|webp)",name),"Unexpected entry name")
            data=z.read(name)
            require(len(data)==stats["bytes"] and sha(data)==stats["sha256"],"Entry checksum differs")
        rows=[json.loads(s) for s in z.read("users.jsonl").decode().split("\n") if s]
        require(all(row["email"].lower()!=new for row in rows),"Target email already has an application record; ask IT to reconcile identities")
        manifests.append(m)
if len(manifests)>1 or any(m.get("bundle") for m in manifests):
    b=[m.get("bundle") for m in manifests]
    require(all(isinstance(x,dict) for x in b),"Do not mix standalone and multipart backups")
    fields=("id","capturedAt","partCount","recordCount","userCount","adminCount")
    require(all(all(x[k]==b[0][k] for k in fields) for x in b) and b[0]["partCount"]==len(b) and sorted(x["partIndex"] for x in b)==list(range(len(b))),"Backup parts are mixed or incomplete")
a.output.mkdir(mode=0o700)
for index,(part,m) in enumerate(zip(a.parts,manifests),1):
    dest=a.output/f"migration-{index:04d}.zip"
    with zipfile.ZipFile(part) as src,zipfile.ZipFile(dest,"w",compression=zipfile.ZIP_STORED) as dst:
        for name in m["entries"]:
            data=src.read(name)
            if name=="users.jsonl":
                rows=[json.loads(s) for s in data.decode().split("\n") if s]
                for row in rows:
                    if row["email"].lower()==old: row["email"]=new
                data="".join(json.dumps(row,ensure_ascii=False,separators=(",",":"))+"\n" for row in rows).encode()
                m["entries"][name]={"bytes":len(data),"sha256":sha(data)}
            dst.writestr(name,data)
        m["accessScope"]["bootstrapAdmin"]=new
        dst.writestr("manifest.json",json.dumps(m,ensure_ascii=False))
    require(dest.stat().st_size<=LIMIT,"Migrated part exceeds ZIP size limit")
print(f"Created {len(manifests)} migration copies. Keep the immutable source set separately.")
