"""Stage and verify the Universal DocBogi 1.1.9 installer payload."""

from install_macos_payload_114 import main


if __name__ == "__main__":
    main(base_version="1.1.8", target_version="1.1.9")
