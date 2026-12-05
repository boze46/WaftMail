use reqwest::{
    header::{ACCEPT_ENCODING, CACHE_CONTROL, CONTENT_TYPE, ETAG, IF_MATCH, IF_NONE_MATCH},
    Client, Method, RequestBuilder, Response, StatusCode, Url,
};
use std::time::Duration;

use super::crypto::MAX_FILE;

const FILE: &str = "waftmail-accounts.v1.enc";
const CREDENTIAL_FILE: &str = "waftmail-credentials.v1.enc";
const CONNECTION_ERROR: &str = "无法连接 WebDAV，请检查地址和网络";
pub(super) const REMOTE_CHANGED: &str = "WebDAV 上的配置已更新，请重新预览";

pub(super) struct Dav {
    client: Client,
    collection: Url,
    file: Url,
}

#[derive(PartialEq)]
pub(super) struct RemoteFile {
    pub etag: Option<String>,
    pub blob: Vec<u8>,
}

pub(super) fn endpoint(raw: &str) -> Result<Url, String> {
    let mut url = Url::parse(raw.trim()).map_err(|_| "WebDAV 地址无效")?;
    if url.scheme() != "https"
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("请输入 HTTPS WebDAV 文件夹地址，用户名和密码单独填写".into());
    }
    if !url.path().ends_with('/') {
        url.path_segments_mut()
            .map_err(|_| "WebDAV 地址无效")?
            .push("");
    }
    Ok(url)
}

impl Dav {
    pub(super) fn new(collection: Url) -> Result<Self, String> {
        Self::for_file(collection, FILE)
    }

    pub(super) fn credentials(collection: Url) -> Result<Self, String> {
        Self::for_file(collection, CREDENTIAL_FILE)
    }

    fn for_file(collection: Url, file: &str) -> Result<Self, String> {
        let client = Client::builder()
            .https_only(!cfg!(test))
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(20))
            .no_gzip()
            .build()
            .map_err(|_| CONNECTION_ERROR)?;
        let file = collection.join(file).map_err(|_| "WebDAV 地址无效")?;
        Ok(Self {
            client,
            collection,
            file,
        })
    }

    async fn send(request: RequestBuilder, user: &str, password: &str) -> Result<Response, String> {
        let response = request
            .basic_auth(user, Some(password))
            .send()
            .await
            .map_err(|_| CONNECTION_ERROR)?;
        match response.status() {
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                Err("WebDAV 登录失败或没有文件夹权限".into())
            }
            status if status.is_redirection() => {
                Err("WebDAV 地址发生跳转，请填写最终的 HTTPS 文件夹地址".into())
            }
            _ => Ok(response),
        }
    }

    pub(super) async fn check_folder(&self, user: &str, password: &str) -> Result<(), String> {
        let request = self
            .client
            .request(
                Method::from_bytes(b"PROPFIND").expect("valid method"),
                self.collection.clone(),
            )
            .header("Depth", "0");
        match Self::send(request, user, password).await?.status() {
            StatusCode::MULTI_STATUS => Ok(()),
            StatusCode::NOT_FOUND => Err("WebDAV 文件夹不存在，请先在网盘中创建".into()),
            _ => Err("这个地址未提供可用的 WebDAV 文件夹".into()),
        }
    }

    pub(super) async fn read(
        &self,
        user: &str,
        password: &str,
    ) -> Result<Option<RemoteFile>, String> {
        let request = self
            .client
            .get(self.file.clone())
            .header(ACCEPT_ENCODING, "identity")
            .header(CACHE_CONTROL, "no-cache");
        let mut response = Self::send(request, user, password).await?;
        match response.status() {
            StatusCode::NOT_FOUND => return Ok(None),
            StatusCode::OK => {}
            _ => return Err("无法读取 WebDAV 同步文件".into()),
        }
        let etag = response
            .headers()
            .get(ETAG)
            .and_then(|value| value.to_str().ok())
            .filter(|value| strong_etag(value))
            .map(str::to_owned);
        let too_large = "WebDAV 同步文件超出大小限制";
        if response
            .content_length()
            .is_some_and(|size| size > MAX_FILE as u64)
        {
            return Err(too_large.into());
        }
        let mut blob = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| CONNECTION_ERROR)? {
            if blob.len() + chunk.len() > MAX_FILE {
                return Err(too_large.into());
            }
            blob.extend_from_slice(&chunk);
        }
        Ok(Some(RemoteFile { etag, blob }))
    }

    // False means another writer won. Never fall back to an unconditional PUT.
    pub(super) async fn write(
        &self,
        user: &str,
        password: &str,
        before: Option<&RemoteFile>,
        blob: Vec<u8>,
    ) -> Result<bool, String> {
        let request = self
            .client
            .put(self.file.clone())
            .header(CONTENT_TYPE, "application/octet-stream");
        let request = match before {
            Some(previous) => request.header(
                IF_MATCH,
                previous
                    .etag
                    .as_deref()
                    .ok_or("WebDAV 服务器未提供支持安全更新的 ETag")?,
            ),
            None => request.header(IF_NONE_MATCH, "*"),
        };
        match Self::send(request.body(blob), user, password)
            .await?
            .status()
        {
            StatusCode::OK | StatusCode::CREATED | StatusCode::NO_CONTENT => Ok(true),
            StatusCode::PRECONDITION_FAILED => Ok(false),
            _ => Err("无法保存 WebDAV 同步文件".into()),
        }
    }
}

fn strong_etag(value: &str) -> bool {
    value
        .strip_prefix('"')
        .and_then(|v| v.strip_suffix('"'))
        .is_some_and(|inner| {
            inner
                .bytes()
                .all(|byte| byte == b'!' || (0x23..=0x7e).contains(&byte))
        })
}
