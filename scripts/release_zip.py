"""Write portable ZIP entries with a common UTC build timestamp."""
import os
from datetime import datetime, timezone
from zipfile import ZIP_DEFLATED, ZipInfo


def build_epoch():
    return int(os.environ.get('SOURCE_DATE_EPOCH', datetime.now(timezone.utc).timestamp()))


def write_entry(archive, name, content, epoch):
    # ZIP timestamps begin in 1980. Use regular file mode for clean cross-OS extraction.
    stamp = datetime.fromtimestamp(max(epoch, 315532800), timezone.utc)
    info = ZipInfo(str(name).replace(chr(92), '/'), stamp.timetuple()[:6])
    info.create_system = 3
    info.external_attr = 0o100644 << 16
    archive.writestr(info, content, compress_type=ZIP_DEFLATED)
