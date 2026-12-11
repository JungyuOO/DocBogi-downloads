"""Stage and verify the Universal DocBogi 1.3.11 installer payload."""

from install_macos_payload_114 import main


if __name__ == "__main__":
    main(
        base_version="1.3.10",
        target_version="1.3.11",
        extra_dist_files=(
            "reminder-popup-preload.cjs",
            "reminder-popup/index.html",
            "reminder-popup/styles.css",
        ),
    )
