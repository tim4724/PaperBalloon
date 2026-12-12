FROM php:8.6-apache

# The endpoints use mbstring for UTF-8 and mail headers. They don't use its
# regex functions, so the build needs no external regex library.
RUN if ! php -r 'exit(extension_loaded("mbstring") ? 0 : 1);'; then \
        docker-php-ext-configure mbstring --disable-mbregex && \
        docker-php-ext-install -j"$(nproc)" mbstring; \
    fi

RUN chown www-data /var/www && \
    a2enmod -q rewrite headers && \
    sed -i 's/AllowOverride None/AllowOverride All/' /etc/apache2/apache2.conf
