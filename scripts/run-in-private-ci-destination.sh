#!/usr/bin/env bash
# This repository currently admits no private CI destinations.
# Keep the legacy entrypoint fail-closed without invoking any publisher.
printf '%s\n' 'PRIVATE_CI_DESTINATION_REJECTED: no authorized private CI carrier; reviewed replacement required' >&2
exit 1
