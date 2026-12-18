require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

Pod::Spec.new do |s|
  s.name         = "AliangTlsPinned"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.homepage     = "https://aliang.xin"
  s.license      = "MIT"
  s.authors      = { "Aliang" => "dev@aliang.xin" }
  s.platforms    = { :ios => min_ios_version_supported }
  s.source       = { :git => "https://aliang.xin/aliang-tls-pinned.git", :tag => "#{s.version}" }

  s.source_files = [
    "ios/**/*.{swift}",
    "ios/**/*.{m,mm}",
  ]

  load 'nitrogen/generated/ios/AliangTlsPinned+autolinking.rb'
  add_nitrogen_files(s)

  s.dependency 'React-jsi'
  s.dependency 'React-callinvoker'
  install_modules_dependencies(s)
end
