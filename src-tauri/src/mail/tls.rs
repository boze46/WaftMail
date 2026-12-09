use std::error::Error;
use std::sync::Arc;
use tokio_rustls::TlsConnector;

#[cfg(test)]
mod tests;
#[cfg(windows)]
mod windows;

pub(crate) fn connector() -> Result<TlsConnector, String> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = rustls::ClientConfig::builder_with_provider(provider.clone())
        .with_safe_default_protocol_versions()
        .map_err(|e| format!("初始化 TLS 协议版本失败: {e}"))?;

    #[cfg(windows)]
    let config = {
        let verifier = rustls_platform_verifier::Verifier::new(provider)
            .map_err(|e| format!("初始化 Windows 邮件证书校验失败: {e}"))?;
        config
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(windows::MailVerifier(verifier)))
    };
    #[cfg(target_os = "linux")]
    let config = {
        let verifier = rustls_platform_verifier::Verifier::new(provider)
            .map_err(|e| format!("初始化 Linux 邮件证书校验失败: {e}"))?;
        config
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(verifier))
    };
    #[cfg(not(any(windows, target_os = "linux")))]
    let config = {
        let mut root_store = rustls::RootCertStore::empty();
        root_store
            .extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        config.with_root_certificates(root_store)
    };

    Ok(TlsConnector::from(Arc::new(config.with_no_client_auth())))
}

pub(crate) fn connection_error(
    protocol: &str,
    stage: &str,
    error: &(dyn Error + 'static),
) -> String {
    certificate_message(protocol, error).unwrap_or_else(|| format!("{protocol} {stage}: {error}"))
}

pub(crate) fn certificate_message(
    protocol: &str,
    mut error: &(dyn Error + 'static),
) -> Option<String> {
    if !cfg!(windows) {
        return None;
    }
    loop {
        if matches!(
            error.downcast_ref::<rustls::Error>(),
            Some(rustls::Error::InvalidCertificate(_))
        ) {
            return Some(format!(
                "无法验证 {protocol} 服务器的证书。请检查网络或联系邮箱管理员。"
            ));
        }
        error = match error.downcast_ref::<std::io::Error>() {
            Some(io) => io.get_ref()?,
            None => error.source()?,
        };
    }
}
