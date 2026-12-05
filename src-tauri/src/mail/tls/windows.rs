use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{CertificateError, DigitallySignedStruct, Error, SignatureScheme};

#[derive(Debug)]
pub(super) struct MailVerifier(pub(super) rustls_platform_verifier::Verifier);

impl ServerCertVerifier for MailVerifier {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        ocsp_response: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, Error> {
        let result =
            self.0
                .verify_server_cert(end_entity, intermediates, server_name, ocsp_response, now);
        if matches!(
            &result,
            Err(Error::InvalidCertificate(CertificateError::NotValidForName))
        ) {
            // Windows has rejected this endpoint. Recover its SANs for discovery, which
            // may try those as separate endpoints and must verify each new connection.
            if let Ok(cert) = rustls::server::ParsedCertificate::try_from(end_entity) {
                if let Err(
                    error @ Error::InvalidCertificate(CertificateError::NotValidForNameContext {
                        ..
                    }),
                ) = rustls::client::verify_server_name(&cert, server_name)
                {
                    return Err(error);
                }
            }
        }
        result
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        signed: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        self.0.verify_tls12_signature(message, cert, signed)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        signed: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        self.0.verify_tls13_signature(message, cert, signed)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.0.supported_verify_schemes()
    }
}
