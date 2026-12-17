"""Короткоживущий сертификат локальной мастерской для одного адреса."""
import datetime as dt
import ipaddress
import os
import sys
from pathlib import Path
from ssl import SSLContext, PROTOCOL_TLS_SERVER

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID

ip = ipaddress.IPv4Address(sys.argv[1])
cert = Path(os.environ["ABAX_PHONE_CERT"])
key = Path(os.environ["ABAX_PHONE_KEY"])
now = dt.datetime.now(dt.timezone.utc)
try:
    SSLContext(PROTOCOL_TLS_SERVER).load_cert_chain(cert, key)
    old = x509.load_pem_x509_certificate(cert.read_bytes())
    names = old.extensions.get_extension_for_class(x509.SubjectAlternativeName)
    if ip in names.value.get_values_for_type(x509.IPAddress) and old.not_valid_before_utc <= now < old.not_valid_after_utc - dt.timedelta(hours=2):
        sys.exit(0)
except (OSError, ValueError, x509.ExtensionNotFound):
    pass

private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, str(ip))])
signed = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
          .public_key(private.public_key()).serial_number(x509.random_serial_number())
          .not_valid_before(now - dt.timedelta(minutes=5)).not_valid_after(now + dt.timedelta(days=7))
          .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ip)]), critical=False)
          .sign(private, hashes.SHA256()))
key.write_bytes(private.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
cert.write_bytes(signed.public_bytes(serialization.Encoding.PEM))
