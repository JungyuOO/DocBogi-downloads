"""Stage and verify the Universal DocBogi 1.4.4 installer payload."""

from install_macos_payload_114 import main


# The shared installer selects package.json, dist and third-party licenses from the donor.
# Its Windows-only resources/app/native directory stays outside that allowlist.
if __name__ == "__main__":
    main(
        base_version="1.4.3",
        target_version="1.4.4",
        extra_dist_files=(
            "reminder-popup-preload.cjs",
            "reminder-popup/index.html",
            "reminder-popup/styles.css",
        ),
    )
