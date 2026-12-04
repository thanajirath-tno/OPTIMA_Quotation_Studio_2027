# R2 storage operations and recovery

Financial records, revisions, access records, audit logs and sequences live in private R2 JSON chunks. Application changes publish through an ETag-protected manifest, so a partial write cannot expose a half-written financial record. The live identity gateway and approved ADMIN/USER rules are unchanged.

Use **Complete backup ZIP** in the application. Save every part and keep the set together. Restore the complete set in dependency order through the existing validation/restore interface. Completed parts can be safely replayed. A restore commits each part atomically, not the whole set; investigate an interrupted part before proceeding. Never delete history merely to fit a backup limit.

The single-part limits remain 1,000 records / 8 MiB structured data / 32 MiB ZIP / 48 MiB expanded data. Multipart snapshots remain bounded at 50,000 records / 24 MiB snapshot metadata. The record store itself refuses publication above 100,000 records or 32 MiB of chunk data. An export beyond the application limit is rejected rather than offered as a usable backup. Arrange provider recovery before growth reaches those limits.

Provider recovery must retain `optima-records/v1/manifest.json`, the immutable chunks it references, and all signature assets. Immutable checkpoints under `optima-records/v1/checkpoints/` preserve manifest versions. Recovery requires an authorized operator to stop writers, select a verified checkpoint, verify every chunk's SHA-256/count/size and referenced signature, and conditionally replace the manifest. Do not restore only an arbitrary chunk or change the manifest while users are saving.

Do not delete old chunks or checkpoints without a verified retention plan and complete reference inventory. Temporary ZIP snapshot expiry does not itself delete its R2 data. Preserve Site ownership, hosting access, source and identity settings separately; data recovery does not restore login sessions or hosting permissions.

A storage checksum error, missing chunk or unsupported limit stops the operation without resetting data. Staff should preserve their draft and contact the administrator. R2 limits writes to the same manifest key, so simultaneous saves may wait several seconds or return a retry/conflict message. Do not repeatedly submit altered financial content as if it were the same retry.
