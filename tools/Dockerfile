FROM php:8.6-apache@sha256:e3165d36189834070b41574d388dbd831cc5ecfefe0e925e2bcc49dfdf42fca5

# The endpoints use mbstring for UTF-8 and mail headers. They don't use its
# regex functions, so the build needs no external regex library.
RUN if ! php -r 'exit(extension_loaded("mbstring") ? 0 : 1);'; then \
        docker-php-ext-configure mbstring --disable-mbregex && \
        docker-php-ext-install -j"$(nproc)" mbstring; \
    fi

RUN chown www-data /var/www && \
    a2enmod -q rewrite headers && \
    sed -i 's/AllowOverride None/AllowOverride All/' /etc/apache2/apache2.conf
