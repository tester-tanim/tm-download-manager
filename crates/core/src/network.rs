//! The network adapters of this computer, for "use this connection only".

use std::net::{IpAddr, Ipv4Addr};

use network_interface::{NetworkInterface, NetworkInterfaceConfig};
use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Adapter {
    pub name: String,
    pub address: IpAddr,
}

/// A documentation-only address (RFC 5737) that no adapter has: binding to it fails.
const NOWHERE: IpAddr = IpAddr::V4(Ipv4Addr::new(192, 0, 2, 1));

fn usable(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => !v4.is_loopback() && !v4.is_link_local() && !v4.is_unspecified(),
        IpAddr::V6(v6) => !v6.is_loopback() && !v6.is_unicast_link_local() && !v6.is_unspecified(),
    }
}

/// Adapters that are connected, each with the address used for it (IPv4 when it has one).
pub fn adapters() -> Vec<Adapter> {
    let Ok(all) = NetworkInterface::show() else {
        return Vec::new();
    };
    let mut out: Vec<Adapter> = all
        .into_iter()
        .filter_map(|i| {
            let mut ips: Vec<IpAddr> = i
                .addr
                .iter()
                .map(|a| a.ip())
                .filter(|ip| usable(*ip))
                .collect();
            ips.sort_by_key(IpAddr::is_ipv6);
            Some(Adapter {
                name: i.name,
                address: *ips.first()?,
            })
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

/// The source address for the adapter `name`; `None` when no adapter is chosen. A chosen
/// adapter that isn't connected gives an address nothing can be sent from: downloads fail
/// rather than leave through another connection (a VPN that dropped, say).
pub fn local_address(name: &str) -> Option<IpAddr> {
    if name.is_empty() {
        return None;
    }
    let found = adapters().into_iter().find(|a| a.name == name);
    if found.is_none() {
        tracing::warn!("the chosen network adapter {name:?} is not connected");
    }
    Some(found.map_or(NOWHERE, |a| a.address))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_adapter_never_falls_back_to_another() {
        assert_eq!(local_address(""), None);
        assert_eq!(local_address("no such adapter"), Some(NOWHERE));
    }
}
