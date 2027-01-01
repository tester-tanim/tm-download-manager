#!/bin/sh
# The browser keeps its helper running while the extension is connected. After an update it would
# go on with the old one; the extension starts the new one by itself.
pkill -x tmdm-native-hos 2>/dev/null || true
exit 0
